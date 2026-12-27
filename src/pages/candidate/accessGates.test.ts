// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Candidate } from '../../lib/types';

const { authState, rpcMock, fromMock, createSignedUrlMock } = vi.hoisted(() => ({
  authState: {
    session: null,
    user: null,
    role: 'candidate' as 'loading' | 'admin' | 'candidate' | 'none' | 'error',
    candidate: null as Candidate | null,
    error: null as string | null,
    refreshRole: vi.fn(async () => {}),
    refreshCandidate: vi.fn(async () => null),
    signOut: vi.fn(async () => {}),
  },
  rpcMock: vi.fn(),
  fromMock: vi.fn(),
  createSignedUrlMock: vi.fn(),
}));

vi.mock('../../lib/auth', () => ({
  AuthProvider: ({ children }: { children: unknown }) => children,
  useAuth: () => authState,
}));

vi.mock('../../lib/supabase', () => ({
  DATA_BUCKET: 'assessment-data',
  isSupabaseConfigured: true,
  errorMessage: async (err: unknown) =>
    err && typeof err === 'object' && 'message' in err ? String((err as { message: unknown }).message) : String(err ?? 'Unknown error'),
  supabase: {
    rpc: rpcMock,
    from: fromMock,
    storage: {
      from: () => ({
        createSignedUrl: createSignedUrlMock,
      }),
    },
  },
}));

import { RequireAdmin, RequireCandidate } from '../../App';
import ScheduledGatePage from './ScheduledGatePage';
import WelcomePage from './WelcomePage';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function makeCandidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    id: 'cand-1',
    assessment_id: 'assess-1',
    email: 'cand@example.com',
    full_name: 'Test Candidate',
    access_starts_at: null,
    access_expires_at: new Date(Date.now() + 3600_000).toISOString(),
    is_active: true,
    status: 'not_started',
    started_at: null,
    submitted_at: null,
    active_seconds: 0,
    last_heartbeat_at: null,
    password_issued_at: null,
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

function renderInRouter(element: ReturnType<typeof createElement>, initialEntry = '/') {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(
      createElement(
        MemoryRouter,
        { initialEntries: [initialEntry] },
        createElement(
          Routes,
          null,
          createElement(Route, { path: '/', element }),
          createElement(Route, { path: '/admin', element }),
          createElement(Route, { path: '/assessment', element: createElement('div', null, 'ASSESSMENT') }),
        ),
      ),
    );
  });
  return {
    container,
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('Candidate access gates, ScheduledGate, and WelcomePage download', () => {
  beforeEach(() => {
    rpcMock.mockReset();
    fromMock.mockReset();
    createSignedUrlMock.mockReset();
    authState.role = 'candidate';
    authState.candidate = makeCandidate();
    authState.error = null;
    authState.refreshCandidate.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows ScheduledGate when client clock is ahead of server start time', async () => {
    // Client thinks access_starts_at already passed 2 min ago, but server says 120s remain
    authState.candidate = makeCandidate({
      access_starts_at: new Date(Date.now() - 120_000).toISOString(),
    });
    rpcMock.mockResolvedValue({ data: 120, error: null });

    const view = renderInRouter(
      createElement(RequireCandidate, null, createElement('div', null, 'WORKSPACE_OPEN')),
    );
    try {
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(rpcMock).toHaveBeenCalledWith('seconds_until_start');
      expect(view.container.textContent).toContain('Your assessment has not opened yet');
      expect(view.container.textContent).not.toContain('WORKSPACE_OPEN');
    } finally {
      view.unmount();
    }
  });

  it('allows access when client clock is past access_expires_at but server still grants access', async () => {
    authState.candidate = makeCandidate({
      access_expires_at: new Date(Date.now() - 60_000).toISOString(),
    });
    fromMock.mockReturnValue({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: { id: 'assess-1' }, error: null }),
        }),
      }),
    });

    const view = renderInRouter(
      createElement(RequireCandidate, null, createElement('div', null, 'WORKSPACE_OPEN')),
    );
    try {
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(view.container.textContent).toContain('WORKSPACE_OPEN');
      expect(view.container.textContent).not.toContain('Access expired');
    } finally {
      view.unmount();
    }
  });

  it('shows Access expired when both client clock and server confirm expiry', async () => {
    authState.candidate = makeCandidate({
      access_expires_at: new Date(Date.now() - 60_000).toISOString(),
    });
    fromMock.mockReturnValue({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      }),
    });

    const view = renderInRouter(
      createElement(RequireCandidate, null, createElement('div', null, 'WORKSPACE_OPEN')),
    );
    try {
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(view.container.textContent).toContain('Access expired');
      expect(view.container.textContent).not.toContain('WORKSPACE_OPEN');
    } finally {
      view.unmount();
    }
  });

  it('offers Return to assessment button when a candidate visits an admin route', () => {
    authState.role = 'candidate';
    const view = renderInRouter(
      createElement(RequireAdmin, null, createElement('div', null, 'ADMIN_ONLY')),
      '/admin',
    );
    try {
      expect(view.container.textContent).toContain('Admin access required');
      expect(view.container.textContent).toContain('Return to assessment');
      expect(view.container.textContent).toContain('Sign out');
    } finally {
      view.unmount();
    }
  });

  it('surfaces server-clock errors in ScheduledGate and unlocks when Check again succeeds', async () => {
    const onUnlocked = vi.fn();
    rpcMock
      .mockResolvedValueOnce({ data: null, error: { message: 'Network offline' } })
      .mockResolvedValueOnce({ data: 0, error: null });

    const view = renderInRouter(createElement(ScheduledGatePage, { onUnlocked }));
    try {
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(view.container.textContent).toContain('Network offline');
      const retryBtn = Array.from(view.container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Check again'),
      );
      expect(retryBtn).toBeTruthy();

      await act(async () => {
        retryBtn!.click();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(onUnlocked).toHaveBeenCalledTimes(1);
    } finally {
      view.unmount();
    }
  });

  it('shows in-app error instead of navigating away when sample data fetch returns non-OK', async () => {
    fromMock.mockImplementation((table: string) => {
      if (table === 'assessments') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: 'assess-1',
                  slug: 'demo',
                  cycle_name: '2026-Q3',
                  title: 'Demo Assessment',
                  intro_md: 'Welcome',
                  domain_modules: [],
                  sample_data_path: 'demo/sample.zip',
                  sample_data_files: [{ filename: 'users.csv', rows: 100 }],
                  status: 'published',
                  total_marks: 100,
                  created_at: new Date().toISOString(),
                  updated_at: new Date().toISOString(),
                },
                error: null,
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            order: async () => ({ data: [], error: null }),
          }),
        }),
      };
    });
    createSignedUrlMock.mockResolvedValue({ data: { signedUrl: 'https://example.supabase.co/storage/v1/object/sign/sample.zip' }, error: null });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('Not found', { status: 404 }));

    const view = renderInRouter(createElement(WelcomePage));
    try {
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(authState.refreshCandidate).toHaveBeenCalledTimes(1);
      const dlBtn = Array.from(view.container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Download sample data'),
      );
      expect(dlBtn).toBeTruthy();

      await act(async () => {
        dlBtn!.click();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(view.container.textContent).toContain('HTTP 404');
    } finally {
      view.unmount();
    }
  });
});
