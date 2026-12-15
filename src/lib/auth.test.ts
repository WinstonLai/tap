// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';

const { getSessionMock, signOutMock, fromMock, state } = vi.hoisted(() => ({
  getSessionMock: vi.fn(),
  signOutMock: vi.fn(),
  fromMock: vi.fn(),
  state: { authChangeCb: null as ((event: string, session: Session | null) => void) | null },
}));

vi.mock('./supabase', () => ({
  errorMessage: async (e: unknown) =>
    e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e),
  supabase: {
    auth: {
      getSession: getSessionMock,
      onAuthStateChange: vi.fn((cb: (event: string, session: Session | null) => void) => {
        state.authChangeCb = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }),
      signOut: signOutMock,
    },
    from: fromMock,
  },
}));

import { AuthProvider, useAuth } from './auth';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function makeSession(uid: string): Session {
  return {
    access_token: 'tok',
    refresh_token: 'ref',
    expires_in: 3600,
    token_type: 'bearer',
    user: { id: uid, email: `${uid}@example.com` } as Session['user'],
  };
}

function makeTableQuery(result: { data: unknown; error: unknown }) {
  return {
    select: vi.fn(() => ({
      eq: vi.fn(() => ({
        maybeSingle: vi.fn().mockResolvedValue(result),
      })),
    })),
  };
}

function mountAuth() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  let latest!: ReturnType<typeof useAuth>;
  const rolesSeen: string[] = [];

  function Probe() {
    latest = useAuth();
    rolesSeen.push(latest.role);
    return null;
  }

  act(() => {
    root.render(createElement(AuthProvider, null, createElement(Probe)));
  });

  return {
    get auth() {
      return latest;
    },
    rolesSeen,
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('AuthProvider role resolution', () => {
  beforeEach(() => {
    state.authChangeCb = null;
    getSessionMock.mockReset();
    signOutMock.mockReset().mockResolvedValue({ error: null });
    fromMock.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('resolves admin role and ignores duplicate SIGNED_IN/TOKEN_REFRESHED without flipping back to loading', async () => {
    const sess = makeSession('admin-1');
    getSessionMock.mockResolvedValue({ data: { session: sess }, error: null });
    fromMock.mockImplementation((table: string) => {
      if (table === 'admins') return makeTableQuery({ data: { user_id: 'admin-1' }, error: null });
      return makeTableQuery({ data: null, error: null });
    });

    const h = mountAuth();
    try {
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(h.auth.role).toBe('admin');
      const prevCount = h.rolesSeen.length;

      // Simulate tab-focus token refresh for the same user
      await act(async () => {
        state.authChangeCb?.('TOKEN_REFRESHED', makeSession('admin-1'));
        await Promise.resolve();
      });

      expect(h.auth.role).toBe('admin');
      expect(h.rolesSeen.slice(prevCount)).not.toContain('loading');
    } finally {
      h.unmount();
    }
  });

  it('produces error role (never none) when role lookup fails', async () => {
    getSessionMock.mockResolvedValue({ data: { session: makeSession('u-err') }, error: null });
    fromMock.mockImplementation(() => makeTableQuery({ data: null, error: { message: 'network down' } }));

    const h = mountAuth();
    try {
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(h.auth.role).toBe('error');
      expect(h.auth.error).toContain('network down');
    } finally {
      h.unmount();
    }
  });

  it('preserves candidate on transient refreshCandidate failure and transitions to none if deleted', async () => {
    const candRow = {
      id: 'cand-1',
      assessment_id: 'a1',
      email: 'cand@example.com',
      full_name: 'Cand',
      access_expires_at: '2026-12-31T00:00:00Z',
      is_active: true,
      status: 'in_progress',
      started_at: null,
      submitted_at: null,
      active_seconds: 0,
      last_heartbeat_at: null,
      password_issued_at: null,
      created_at: '2026-10-01T00:00:00Z',
    };

    getSessionMock.mockResolvedValue({ data: { session: makeSession('cand-1') }, error: null });
    fromMock
      .mockImplementationOnce(() => makeTableQuery({ data: null, error: null })) // admins
      .mockImplementationOnce(() => makeTableQuery({ data: candRow, error: null })) // candidates
      .mockImplementationOnce(() => makeTableQuery({ data: null, error: { message: 'timeout' } })) // transient refresh err
      .mockImplementationOnce(() => makeTableQuery({ data: null, error: null })); // candidate deleted

    const h = mountAuth();
    try {
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(h.auth.role).toBe('candidate');
      expect(h.auth.candidate?.id).toBe('cand-1');

      // Transient refresh error keeps candidate intact
      const kept = await act(async () => h.auth.refreshCandidate());
      expect(kept?.id).toBe('cand-1');
      expect(h.auth.role).toBe('candidate');

      // Deleted candidate flips role to 'none'
      const deleted = await act(async () => h.auth.refreshCandidate());
      expect(deleted).toBeNull();
      expect(h.auth.role).toBe('none');
    } finally {
      h.unmount();
    }
  });

  it('purges cached pending answers and clears auth state on signOut even if supabase.auth.signOut rejects', async () => {
    window.localStorage.setItem('h365_pending_cand-1_a1__A1:main', JSON.stringify({ patch: { code: 'SECRET' } }));
    window.localStorage.setItem('theme', 'dark');
    getSessionMock.mockResolvedValue({ data: { session: makeSession('admin-1') }, error: null });
    fromMock.mockImplementation((table: string) => {
      if (table === 'admins') return makeTableQuery({ data: { user_id: 'admin-1' }, error: null });
      return makeTableQuery({ data: null, error: null });
    });
    signOutMock.mockRejectedValueOnce(new Error('network error'));

    const h = mountAuth();
    try {
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(h.auth.role).toBe('admin');

      await act(async () => {
        await expect(h.auth.signOut()).rejects.toThrow('network error');
      });

      expect(h.auth.role).toBe('none');
      expect(h.auth.session).toBeNull();
      expect(window.localStorage.getItem('h365_pending_cand-1_a1__A1:main')).toBeNull();
      expect(window.localStorage.getItem('theme')).toBe('dark');
    } finally {
      window.localStorage.clear();
      h.unmount();
    }
  });
});
