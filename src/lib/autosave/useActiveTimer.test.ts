// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { rpcMock } = vi.hoisted(() => ({
  rpcMock: vi.fn(),
}));

vi.mock('../supabase', () => ({
  supabase: {
    rpc: rpcMock,
  },
}));

import { useActiveTimer, type AccessErrorCode } from './useActiveTimer';
import { waitForPendingTimerPause } from './timerSync';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

type TimerApi = ReturnType<typeof useActiveTimer>;

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  });
}

function mountTimer(opts: {
  enabled?: boolean;
  initialSeconds?: number;
  onAccessError?: (code: AccessErrorCode) => void;
}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  let latest!: TimerApi;

  function Harness() {
    latest = useActiveTimer({
      enabled: opts.enabled ?? true,
      initialSeconds: opts.initialSeconds ?? 10,
      onAccessError: opts.onAccessError,
    });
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

describe('useActiveTimer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    rpcMock.mockReset();
    setVisibility('visible');
  });

  afterEach(() => {
    vi.useRealTimers();
    setVisibility('visible');
  });

  it('sends opening heartbeat, ticks every second, pauses on hide, and resumes on visible', async () => {
    rpcMock.mockImplementation(async (fn: string) => {
      if (fn === 'heartbeat') return { data: { active_seconds: 15 }, error: null };
      if (fn === 'pause_timer') return { data: { active_seconds: 20 }, error: null };
      return { data: null, error: null };
    });

    const h = mountTimer({ initialSeconds: 10 });
    try {
      await act(async () => {
        await Promise.resolve();
      });
      expect(rpcMock).toHaveBeenCalledWith('heartbeat');
      expect(h.api.activeSeconds).toBe(15);
      expect(h.api.isPaused).toBe(false);

      act(() => {
        vi.advanceTimersByTime(3000);
      });
      expect(h.api.activeSeconds).toBe(18);

      // Tab hidden -> pause_timer
      await act(async () => {
        setVisibility('hidden');
        document.dispatchEvent(new Event('visibilitychange'));
        await Promise.resolve();
      });
      expect(rpcMock).toHaveBeenCalledWith('pause_timer');
      expect(h.api.isPaused).toBe(true);
      expect(h.api.activeSeconds).toBe(20);

      // While hidden, visual ticker does not increment
      act(() => {
        vi.advanceTimersByTime(5000);
      });
      expect(h.api.activeSeconds).toBe(20);

      // Tab visible again -> heartbeat
      await act(async () => {
        setVisibility('visible');
        document.dispatchEvent(new Event('visibilitychange'));
        await Promise.resolve();
      });
      expect(rpcMock.mock.calls.filter((c) => c[0] === 'heartbeat').length).toBeGreaterThanOrEqual(2);
      expect(h.api.isPaused).toBe(false);
    } finally {
      h.unmount();
    }
  });

  it('re-issues pause_timer when pause() races with an in-flight heartbeat', async () => {
    let resolveHb!: (v: { data: { active_seconds: number }; error: null }) => void;
    const hbPromise = new Promise<{ data: { active_seconds: number }; error: null }>((r) => {
      resolveHb = r;
    });

    rpcMock.mockImplementation((fn: string) => {
      if (fn === 'heartbeat') return hbPromise;
      return Promise.resolve({ data: { active_seconds: 30 }, error: null });
    });

    const h = mountTimer({ initialSeconds: 10 });
    try {
      expect(rpcMock).toHaveBeenCalledWith('heartbeat');

      // Pause while opening heartbeat is still in flight
      await act(async () => {
        await h.api.pause();
      });
      expect(h.api.isPaused).toBe(true);

      // Now heartbeat resolves: must NOT un-pause and must re-issue pause_timer
      await act(async () => {
        resolveHb({ data: { active_seconds: 12 }, error: null });
        await Promise.resolve();
      });

      expect(h.api.isPaused).toBe(true);
      expect(rpcMock.mock.calls.filter((c) => c[0] === 'pause_timer').length).toBe(2);
    } finally {
      h.unmount();
    }
  });

  it('reports ACCESS_EXPIRED, ACCESS_NOT_STARTED, and ASSESSMENT_UNAVAILABLE via onAccessError', async () => {
    const seen: AccessErrorCode[] = [];
    for (const code of ['ACCESS_EXPIRED', 'ACCESS_NOT_STARTED', 'ASSESSMENT_UNAVAILABLE'] as const) {
      rpcMock.mockResolvedValueOnce({ data: null, error: { message: code } });
      const h = mountTimer({ onAccessError: (c) => seen.push(c) });
      await act(async () => {
        await Promise.resolve();
      });
      h.unmount();
    }
    expect(seen).toEqual(['ACCESS_EXPIRED', 'ACCESS_NOT_STARTED', 'ASSESSMENT_UNAVAILABLE']);
  });

  it('stops ticking visually while heartbeats fail offline and re-syncs immediately on online event', async () => {
    rpcMock
      .mockResolvedValueOnce({ data: { active_seconds: 50 }, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'Failed to fetch' } })
      .mockResolvedValueOnce({ data: { active_seconds: 80 }, error: null });

    const h = mountTimer({ initialSeconds: 50 });
    try {
      await act(async () => {
        await Promise.resolve();
      });
      expect(h.api.activeSeconds).toBe(50);

      // Advance 30s -> heartbeat fails offline
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await Promise.resolve();
      });
      const frozenAt = h.api.activeSeconds;

      // Subsequent seconds while offline must NOT keep drifting upward
      act(() => {
        vi.advanceTimersByTime(10_000);
      });
      expect(h.api.activeSeconds).toBe(frozenAt);

      // Coming back online immediately re-syncs with server
      await act(async () => {
        window.dispatchEvent(new Event('online'));
        await Promise.resolve();
      });
      expect(h.api.activeSeconds).toBe(80);
    } finally {
      h.unmount();
    }
  });

  it('banks active time via pause_timer when unmounting an active session and exposes completion to waitForPendingTimerPause', async () => {
    let resolvePause!: (v: { data: { active_seconds: number }; error: null }) => void;
    const pausePromise = new Promise<{ data: { active_seconds: number }; error: null }>((r) => {
      resolvePause = r;
    });
    rpcMock.mockImplementation((fn: string) => {
      if (fn === 'heartbeat') return Promise.resolve({ data: { active_seconds: 40 }, error: null });
      if (fn === 'pause_timer') return pausePromise;
      return Promise.resolve({ data: null, error: null });
    });

    const h = mountTimer({ initialSeconds: 40 });
    await act(async () => {
      await Promise.resolve();
    });
    expect(rpcMock).toHaveBeenCalledWith('heartbeat');

    h.unmount();
    expect(rpcMock).toHaveBeenCalledWith('pause_timer');

    let waited = false;
    const waitPromise = waitForPendingTimerPause().then(() => {
      waited = true;
    });
    await Promise.resolve();
    expect(waited).toBe(false);

    resolvePause({ data: { active_seconds: 45 }, error: null });
    await waitPromise;
    expect(waited).toBe(true);
  });

  it('swallows network rejections in pause() and resumes cleanly on hide->show during in-flight heartbeat', async () => {
    let resolveFirstHb!: (v: { data: { active_seconds: number }; error: null }) => void;
    const firstHb = new Promise<{ data: { active_seconds: number }; error: null }>((r) => {
      resolveFirstHb = r;
    });
    let hbCount = 0;
    rpcMock.mockImplementation((fn: string) => {
      if (fn === 'heartbeat') {
        hbCount += 1;
        return hbCount === 1 ? firstHb : Promise.resolve({ data: { active_seconds: 25 }, error: null });
      }
      return Promise.reject(new Error('offline'));
    });

    const h = mountTimer({ initialSeconds: 10 });
    try {
      // Tab hides (pause_timer rejects offline) then immediately returns visible while first heartbeat is in flight
      await act(async () => {
        setVisibility('hidden');
        document.dispatchEvent(new Event('visibilitychange'));
        await Promise.resolve();
      });
      expect(h.api.isPaused).toBe(true);

      act(() => {
        setVisibility('visible');
        document.dispatchEvent(new Event('visibilitychange'));
      });

      await act(async () => {
        resolveFirstHb({ data: { active_seconds: 15 }, error: null });
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(h.api.isPaused).toBe(false);
      expect(h.api.activeSeconds).toBe(25);
      // Direct pause() call must also not throw on rejection
      await expect(act(async () => h.api.pause())).resolves.toBeUndefined();
    } finally {
      h.unmount();
    }
  });
});
