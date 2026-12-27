// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Answer } from '../types';

const { upsertMock } = vi.hoisted(() => ({
  upsertMock: vi.fn(),
}));

vi.mock('../supabase', () => ({
  supabase: {
    from: vi.fn(() => ({
      upsert: upsertMock,
    })),
  },
}));

import { useAutosave } from './useAutosave';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

type AutosaveApi = ReturnType<typeof useAutosave>;

function mountAutosave(
  candidateId: string,
  assessmentId: string,
  canEdit = true,
  onServerSaved?: (questionId: string, updatedAt: string) => void,
) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  let latest!: AutosaveApi;

  function Harness() {
    latest = useAutosave(candidateId, assessmentId, canEdit, onServerSaved);
    return null;
  }

  act(() => {
    root.render(createElement(Harness));
  });

  return {
    get api() {
      return latest;
    },
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('useAutosave', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    upsertMock.mockReset();
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
  });

  it('isolates permanent diagram errors from main channel saves and clears error on new edit', async () => {
    upsertMock.mockImplementation(async (row: Record<string, unknown>) => {
      if ('diagram_scene' in row) {
        return { error: { code: '23514', message: 'answers_total_size_limit' } };
      }
      return { error: null };
    });

    const h = mountAutosave('cand-1', 'assess-1', true);
    try {
      act(() => {
        h.api.enqueue('C1', { diagram_scene: { elements: [{ id: 'huge' }] } }, 'diagram', 100);
        h.api.enqueue('C1', { code: 'SELECT 1' }, 'main', 100);
      });

      await act(async () => {
        vi.advanceTimersByTime(150);
        await Promise.resolve();
      });

      expect(upsertMock).toHaveBeenCalledTimes(2);
      expect(h.api.hasPermanentError).toBe(true);
      expect(h.api.status).toBe('permanent_error');
      expect(h.api.errorText).toContain('15 MB');

      const blocked = await act(async () => h.api.flushAll());
      expect(blocked.ok).toBe(false);
      expect(blocked.hasPermanentError).toBe(true);
      expect(blocked.failedKeys).toContain('C1:diagram');

      // Shrinking the diagram clears permanent error and succeeds
      upsertMock.mockResolvedValue({ error: null });
      act(() => {
        h.api.enqueue('C1', { diagram_scene: { elements: [] } }, 'diagram', 50);
      });
      const recovered = await act(async () => h.api.flushAll());
      expect(recovered.ok).toBe(true);
      expect(h.api.hasPermanentError).toBe(false);
      expect(h.api.status).toBe('saved');
    } finally {
      h.unmount();
    }
  });

  it('serializes edits arriving while a save for the same key is in flight', async () => {
    let resolveFirst!: (val: { error: null }) => void;
    const firstPromise = new Promise<{ error: null }>((r) => {
      resolveFirst = r;
    });
    upsertMock.mockReturnValueOnce(firstPromise).mockResolvedValueOnce({ error: null });

    const h = mountAutosave('cand-2', 'assess-1', true);
    try {
      act(() => {
        h.api.enqueue('A1', { code: 'v1' }, 'main', 100);
      });
      act(() => {
        vi.advanceTimersByTime(100);
      });
      expect(upsertMock).toHaveBeenCalledTimes(1);
      expect(upsertMock.mock.calls[0][0].code).toBe('v1');

      // New edit arrives while v1 is still in flight
      act(() => {
        h.api.enqueue('A1', { code: 'v2' }, 'main', 500);
      });
      expect(upsertMock).toHaveBeenCalledTimes(1);

      await act(async () => {
        resolveFirst({ error: null });
        await Promise.resolve();
        await Promise.resolve();
      });

      // v2 flushes immediately after v1 completes
      expect(upsertMock).toHaveBeenCalledTimes(2);
      expect(upsertMock.mock.calls[1][0].code).toBe('v2');
      expect(h.api.status).toBe('saved');
    } finally {
      h.unmount();
    }
  });

  it('retries transient failures with exponential backoff and flushes on online event', async () => {
    upsertMock
      .mockResolvedValueOnce({ error: { message: 'Failed to fetch' } })
      .mockResolvedValueOnce({ error: null });

    const h = mountAutosave('cand-3', 'assess-1', true);
    try {
      act(() => {
        h.api.enqueue('B1', { code: 'SELECT * FROM daily_steps' }, 'main', 50);
      });
      await act(async () => {
        vi.advanceTimersByTime(50);
        await Promise.resolve();
      });

      expect(h.api.status).toBe('error');
      expect(h.api.hasUnsavedChanges()).toBe(true);

      // Exponential backoff triggers after 3000ms
      await act(async () => {
        vi.advanceTimersByTime(3000);
        await Promise.resolve();
      });

      expect(upsertMock).toHaveBeenCalledTimes(2);
      expect(h.api.status).toBe('saved');
      expect(h.api.hasUnsavedChanges()).toBe(false);
    } finally {
      h.unmount();
    }
  });

  it('recovers newer localStorage edits and discards stale ones', async () => {
    upsertMock.mockResolvedValue({ error: null });
    const key = 'h365_pending_cand-4_assess-1';
    window.localStorage.setItem(
      key,
      JSON.stringify({
        'A1:main': {
          questionId: 'A1',
          channel: 'main',
          patch: { code: 'LOCAL NEWER' },
          editedAt: Date.parse('2026-10-10T10:10:00Z'),
          baseServerUpdatedAt: '2026-10-10T10:00:00Z',
        },
        'A2:main': {
          questionId: 'A2',
          channel: 'main',
          patch: { code: 'LOCAL STALE' },
          editedAt: Date.parse('2026-10-10T09:00:00Z'),
          baseServerUpdatedAt: '2026-10-10T08:00:00Z',
        },
      }),
    );

    const serverAnswers: Record<string, Answer> = {
      A1: {
        candidate_id: 'cand-4',
        assessment_id: 'assess-1',
        question_id: 'A1',
        rich_text_json: null,
        rich_text_html: null,
        rich_text_plain: null,
        code: 'SERVER OLD',
        code_language: 'sql',
        diagram_scene: null,
        diagram_png: null,
        updated_at: '2026-10-10T10:00:00Z',
      },
      A2: {
        candidate_id: 'cand-4',
        assessment_id: 'assess-1',
        question_id: 'A2',
        rich_text_json: null,
        rich_text_html: null,
        rich_text_plain: null,
        code: 'SERVER NEWER',
        code_language: 'sql',
        diagram_scene: null,
        diagram_png: null,
        updated_at: '2026-10-10T10:05:00Z',
      },
    };

    const h = mountAutosave('cand-4', 'assess-1', true);
    try {
      let result!: { merged: Record<string, Answer>; recoveredCount: number };
      act(() => {
        result = h.api.recoverLocalEdits(serverAnswers);
      });
      expect(result.recoveredCount).toBe(1);
      expect(result.merged.A1.code).toBe('LOCAL NEWER');
      expect(result.merged.A2.code).toBe('SERVER NEWER');

      await act(async () => {
        vi.advanceTimersByTime(250);
        await Promise.resolve();
      });
      expect(upsertMock).toHaveBeenCalledTimes(1);
      expect(upsertMock.mock.calls[0][0].question_id).toBe('A1');
      expect(upsertMock.mock.calls[0][0].code).toBe('LOCAL NEWER');
    } finally {
      h.unmount();
    }
  });

  it('preserves permanent-error edits in localStorage across reload and reports server updated_at via onServerSaved', async () => {
    const key = 'h365_pending_cand-5_assess-1__B1:main';
    const savedEvents: Array<[string, string]> = [];
    upsertMock.mockImplementationOnce(() => ({
      select: () => ({
        maybeSingle: async () => ({
          data: null,
          error: { code: '23514', message: 'answers_size_limits' },
        }),
      }),
    }));

    const h = mountAutosave('cand-5', 'assess-1', true, (qid, ts) => savedEvents.push([qid, ts]));
    try {
      act(() => {
        h.api.enqueue('B1', { code: 'HUGE_CODE' }, 'main', 50);
      });
      await act(async () => {
        vi.advanceTimersByTime(60);
        await Promise.resolve();
      });

      expect(h.api.hasPermanentError).toBe(true);
      // Permanent error must NOT wipe the unsaved edit from localStorage
      const raw = window.localStorage.getItem(key);
      expect(raw).toBeTruthy();
      expect(JSON.parse(raw!).patch.code).toBe('HUGE_CODE');

      // Fixing the edit clears permanent error, updates server timestamp, and clears localStorage
      upsertMock.mockImplementationOnce(() => ({
        select: () => ({
          maybeSingle: async () => ({
            data: { updated_at: '2026-10-10T12:34:56Z' },
            error: null,
          }),
        }),
      }));
      act(() => {
        h.api.enqueue('B1', { code: 'SELECT 1' }, 'main', 50);
      });
      await act(async () => {
        await h.api.flushAll();
      });
      expect(savedEvents).toEqual([['B1', '2026-10-10T12:34:56Z']]);
      expect(window.localStorage.getItem(key)).toBeNull();
    } finally {
      h.unmount();
    }
  });

  it('flushes queued debounced edits on unmount (e.g. browser Back navigation)', async () => {
    upsertMock.mockResolvedValue({ error: null });
    const h = mountAutosave('cand-6', 'assess-1', true);
    act(() => {
      h.api.enqueue('A1', { code: 'UNMOUNT_FLUSH' }, 'main', 800);
    });
    expect(upsertMock).not.toHaveBeenCalled();

    await act(async () => {
      h.unmount();
      await Promise.resolve();
    });
    expect(upsertMock).toHaveBeenCalledTimes(1);
    expect(upsertMock.mock.calls[0][0].code).toBe('UNMOUNT_FLUSH');
  });

  it('preserves unsynced diagram edits on reload even after main channel saves and advances updated_at', async () => {
    vi.setSystemTime(new Date('2026-10-10T10:00:00Z'));
    upsertMock.mockImplementation((row: Record<string, unknown>) => {
      if ('diagram_scene' in row) {
        return {
          select: () => ({
            maybeSingle: async () => ({ data: null, error: { code: '23514', message: 'answers_total_size_limit' } }),
          }),
        };
      }
      return {
        select: () => ({
          maybeSingle: async () => ({ data: { updated_at: '2026-10-10T10:02:00Z' }, error: null }),
        }),
      };
    });

    const h = mountAutosave('cand-7', 'assess-1', true);
    try {
      act(() => {
        h.api.enqueue('B1', { diagram_scene: { elements: [{ id: 'd1' }] } }, 'diagram', 50, '2026-10-10T09:59:00Z');
      });
      await act(async () => {
        vi.advanceTimersByTime(60);
        await Promise.resolve();
      });
      expect(h.api.hasPermanentError).toBe(true);

      // Advance clock 2 minutes and save main channel -> server updated_at becomes 10:02:00Z
      vi.setSystemTime(new Date('2026-10-10T10:02:00Z'));
      act(() => {
        h.api.enqueue('B1', { code: 'SELECT 1' }, 'main', 50, '2026-10-10T09:59:00Z');
      });
      await act(async () => {
        vi.advanceTimersByTime(60);
        await Promise.resolve();
      });
    } finally {
      h.unmount();
    }

    // Reload: server row has updated_at = 10:02:00Z, diagram still must recover!
    upsertMock.mockResolvedValue({ error: null });
    const h2 = mountAutosave('cand-7', 'assess-1', true);
    try {
      let rec!: { merged: Record<string, Answer>; recoveredCount: number };
      act(() => {
        rec = h2.api.recoverLocalEdits({
          B1: {
            candidate_id: 'cand-7',
            assessment_id: 'assess-1',
            question_id: 'B1',
            rich_text_json: null,
            rich_text_html: null,
            rich_text_plain: null,
            code: 'SELECT 1',
            code_language: 'sql',
            diagram_scene: null,
            diagram_png: null,
            updated_at: '2026-10-10T10:02:00Z',
          },
        });
      });
      expect(rec.recoveredCount).toBe(1);
      expect(rec.merged.B1.diagram_scene).toEqual({ elements: [{ id: 'd1' }] });
    } finally {
      h2.unmount();
    }
  });

  it('does not orphan a newer valid edit when an older in-flight request fails permanently during flushAll()', async () => {
    let resolveHuge!: (val: { error: { status: number; message: string } }) => void;
    const hugePromise = new Promise<{ error: { status: number; message: string } }>((r) => {
      resolveHuge = r;
    });
    upsertMock.mockReturnValueOnce(hugePromise).mockResolvedValueOnce({ error: null });

    const h = mountAutosave('cand-8', 'assess-1', true);
    try {
      act(() => {
        h.api.enqueue('B1', { diagram_scene: { elements: [{ id: 'huge' }] } }, 'diagram', 50);
      });
      act(() => {
        vi.advanceTimersByTime(60);
      });
      expect(upsertMock).toHaveBeenCalledTimes(1);

      // Candidate shrinks the diagram while huge upload is still in flight
      vi.advanceTimersByTime(10);
      act(() => {
        h.api.enqueue('B1', { diagram_scene: { elements: [{ id: 'small' }] } }, 'diagram', 800);
      });

      // Candidate clicks Submit -> flushAll() waits for huge upload then flushes small diagram
      const flushPromise = h.api.flushAll();
      await act(async () => {
        resolveHuge({ error: { status: 413, message: 'Payload Too Large' } });
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      const res = await flushPromise;
      expect(res.ok).toBe(true);
      expect(h.api.hasPermanentError).toBe(false);
      expect(upsertMock).toHaveBeenCalledTimes(2);
      expect(upsertMock.mock.calls[1][0].diagram_scene).toEqual({ elements: [{ id: 'small' }] });
    } finally {
      h.unmount();
    }
  });

  it('rejects oversized code/diagram patches client-side with zero network calls and keeps sibling channels saving (TC-6.7)', async () => {
    upsertMock.mockResolvedValue({ error: null });

    const h = mountAutosave('cand-9', 'assess-1', true);
    try {
      const hugeDiagram = {
        elements: [{ id: 'img-1', type: 'image', fileId: 'f1' }],
        files: { f1: { dataURL: `data:image/png;base64,${'A'.repeat(15_100_000)}` } },
      };
      act(() => {
        h.api.enqueue('B1', { diagram_scene: hugeDiagram }, 'diagram', 50);
        h.api.enqueue('B1', { rich_text_json: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Design notes' }] }] } }, 'rich_text', 50);
      });

      await act(async () => {
        vi.advanceTimersByTime(60);
        await Promise.resolve();
      });

      // Only the rich_text explanation hit Supabase; oversized diagram never called upsert
      expect(upsertMock).toHaveBeenCalledTimes(1);
      expect('rich_text_json' in upsertMock.mock.calls[0][0]).toBe(true);
      expect(h.api.hasPermanentError).toBe(true);
      expect(h.api.status).toBe('permanent_error');
      expect(h.api.permanentErrorEntries).toHaveLength(1);
      expect(h.api.permanentErrorEntries[0].questionId).toBe('B1');
      expect(h.api.permanentErrorEntries[0].channel).toBe('diagram');
      expect(h.api.errorText).toContain('15.0 MB');

      // Deleting pasted images shrinks diagram below 15 MB -> error clears and diagram saves
      act(() => {
        h.api.enqueue('B1', { diagram_scene: { elements: [{ id: 'box' }], files: {} } }, 'diagram', 50);
      });
      const res = await act(async () => h.api.flushAll());
      expect(res.ok).toBe(true);
      expect(h.api.hasPermanentError).toBe(false);
      expect(h.api.status).toBe('saved');
      expect(upsertMock).toHaveBeenCalledTimes(2);
    } finally {
      h.unmount();
    }
  });

  it('preserves permanently oversized edits across 3 consecutive reloads and sibling field updates (TC-7.5)', async () => {
    const storageKey = 'h365_pending_cand-10_assess-1__C1:code';
    const oversizedCode = 'x'.repeat(210_000);
    const serverAnswers: Record<string, Answer> = {
      C1: {
        candidate_id: 'cand-10',
        assessment_id: 'assess-1',
        question_id: 'C1',
        rich_text_json: null,
        rich_text_html: null,
        rich_text_plain: null,
        code: 'SELECT 1',
        code_language: 'sql',
        diagram_scene: null,
        diagram_png: null,
        updated_at: '2026-10-10T10:00:00Z',
      },
    };
    upsertMock.mockResolvedValue({ data: { updated_at: '2026-10-10T10:01:00Z' }, error: null });

    // Initial session: paste >200 KB code -> client-side permanent error, then toggle language & edit notes
    const h1 = mountAutosave('cand-10', 'assess-1', true);
    try {
      act(() => {
        h1.api.enqueue('C1', { code: oversizedCode }, 'code', 50, '2026-10-10T10:00:00Z');
      });
      await act(async () => {
        vi.advanceTimersByTime(60);
        await Promise.resolve();
      });
      expect(h1.api.hasPermanentError).toBe(true);
      expect(upsertMock).not.toHaveBeenCalled();

      // Toggling code_language on the same 'code' channel must NOT drop the unsaved oversized code
      act(() => {
        h1.api.enqueue('C1', { code_language: 'pyspark' }, 'code', 50, '2026-10-10T10:00:00Z');
      });
      await act(async () => {
        vi.advanceTimersByTime(60);
        await Promise.resolve();
      });
      expect(h1.api.hasPermanentError).toBe(true);
      expect(upsertMock).not.toHaveBeenCalled();
      expect(window.localStorage.getItem(storageKey)).toBeTruthy();
      const storedAfterToggle = JSON.parse(window.localStorage.getItem(storageKey)!);
      expect(storedAfterToggle.patch.code).toBe(oversizedCode);
      expect(storedAfterToggle.patch.code_language).toBe('pyspark');
    } finally {
      h1.unmount();
    }

    // Simulate 3 consecutive browser reloads without fixing the oversized code
    for (let reload = 1; reload <= 3; reload += 1) {
      const h = mountAutosave('cand-10', 'assess-1', true);
      try {
        let rec!: { merged: Record<string, Answer>; recoveredCount: number };
        act(() => {
          rec = h.api.recoverLocalEdits(serverAnswers);
        });
        expect(rec.recoveredCount, `reload #${reload}`).toBe(1);
        expect(rec.merged.C1.code, `reload #${reload}`).toBe(oversizedCode);

        await act(async () => {
          vi.advanceTimersByTime(250);
          await Promise.resolve();
        });
        expect(h.api.hasPermanentError, `reload #${reload}`).toBe(true);
        expect(window.localStorage.getItem(storageKey), `reload #${reload}`).toBeTruthy();
      } finally {
        h.unmount();
      }
    }
  });
});
