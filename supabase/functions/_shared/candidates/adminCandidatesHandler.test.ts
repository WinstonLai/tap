import { describe, expect, it, vi } from 'vitest';
import {
  generatePassword,
  handleAdminCandidatesAction,
  type AdminCandidatesDeps,
} from './adminCandidatesHandler';
import { buildCorsHeaders, parseAllowedOrigins, warnIfCorsWildcard } from '../cors';

const ASSESS_ID = '11111111-1111-4111-8111-111111111111';
const CAND_ID = '22222222-2222-4222-8222-222222222222';

function makeDeps(overrides: Partial<AdminCandidatesDeps> = {}): AdminCandidatesDeps {
  return {
    actorUserId: 'admin-user-1',
    nowIso: () => '2026-10-01T00:00:00.000Z',
    passwordGenerator: () => 'Abcd-Efgh-2345',
    findAssessment: vi.fn().mockResolvedValue({ data: { id: ASSESS_ID, status: 'published' }, error: null }),
    createAuthUser: vi.fn().mockResolvedValue({ data: { user: { id: CAND_ID } }, error: null }),
    insertCandidate: vi.fn().mockImplementation(async (row) => ({ data: { ...row, status: 'not_started' }, error: null })),
    deleteAuthUser: vi.fn().mockResolvedValue({ error: null }),
    findCandidate: vi.fn().mockResolvedValue({ data: { id: CAND_ID, access_starts_at: null }, error: null }),
    isAdminUser: vi.fn().mockResolvedValue({ isAdmin: false, error: null }),
    updateAuthPassword: vi.fn().mockResolvedValue({ error: null }),
    updateCandidate: vi.fn().mockImplementation(async (id, patch) => ({ data: { id, ...patch }, error: null })),
    logError: vi.fn(),
    ...overrides,
  };
}

describe('admin-candidates core action handler', () => {
  it('generates formatted 12-char passwords (xxxx-xxxx-xxxx)', () => {
    const pw = generatePassword();
    expect(pw).toMatch(/^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$/);
  });

  it('validates inputs and rejects draft/missing assessments on create', async () => {
    const deps = makeDeps();
    expect((await handleAdminCandidatesAction({ action: 'ping' }, deps)).body).toEqual({ ok: true });

    const badEmail = await handleAdminCandidatesAction(
      { action: 'create', email: 'not-an-email', assessment_id: ASSESS_ID, access_expires_at: '2026-12-01T00:00:00Z' },
      deps,
    );
    expect(badEmail.status).toBe(400);

    const badWindow = await handleAdminCandidatesAction(
      {
        action: 'create',
        email: 'a@b.sg',
        assessment_id: ASSESS_ID,
        access_starts_at: '2026-12-02T00:00:00Z',
        access_expires_at: '2026-12-01T00:00:00Z',
      },
      deps,
    );
    expect(badWindow.status).toBe(400);

    const draftDeps = makeDeps({
      findAssessment: vi.fn().mockResolvedValue({ data: { id: ASSESS_ID, status: 'draft' }, error: null }),
    });
    const draftRes = await handleAdminCandidatesAction(
      { action: 'create', email: 'a@b.sg', assessment_id: ASSESS_ID, access_expires_at: '2026-12-01T00:00:00Z' },
      draftDeps,
    );
    expect(draftRes.status).toBe(400);
    expect(String(draftRes.body.error)).toContain('published');
  });

  it('rolls back orphaned auth user when candidates insert fails', async () => {
    const deleteAuthUser = vi.fn().mockResolvedValue({ error: null });
    const deps = makeDeps({
      insertCandidate: vi.fn().mockResolvedValue({ data: null, error: { message: 'duplicate key' } }),
      deleteAuthUser,
    });

    const res = await handleAdminCandidatesAction(
      { action: 'create', email: 'c@b.sg', assessment_id: ASSESS_ID, access_expires_at: '2026-12-01T00:00:00Z' },
      deps,
    );
    expect(res.status).toBe(400);
    expect(deleteAuthUser).toHaveBeenCalledWith(CAND_ID);

    // If rollback also fails, returns 500 with cleanup warning
    const failedRollbackDeps = makeDeps({
      insertCandidate: vi.fn().mockResolvedValue({ data: null, error: { message: 'db fail' } }),
      deleteAuthUser: vi.fn().mockResolvedValue({ error: { message: 'auth delete fail' } }),
    });
    const res500 = await handleAdminCandidatesAction(
      { action: 'create', email: 'c@b.sg', assessment_id: ASSESS_ID, access_expires_at: '2026-12-01T00:00:00Z' },
      failedRollbackDeps,
    );
    expect(res500.status).toBe(500);
    expect(String(res500.body.error)).toContain('orphaned auth user');
  });

  it('blocks admin accounts on reset_password/delete and updates auth before DB metadata', async () => {
    const adminTargetDeps = makeDeps({
      isAdminUser: vi.fn().mockResolvedValue({ isAdmin: true, error: null }),
    });
    expect((await handleAdminCandidatesAction({ action: 'reset_password', candidate_id: CAND_ID }, adminTargetDeps)).status).toBe(400);
    expect((await handleAdminCandidatesAction({ action: 'delete', candidate_id: CAND_ID }, adminTargetDeps)).status).toBe(400);

    // Auth update failure must not touch candidate DB row
    const updateCandidate = vi.fn();
    const authFailDeps = makeDeps({
      updateAuthPassword: vi.fn().mockResolvedValue({ error: { message: 'auth error' } }),
      updateCandidate,
    });
    const failRes = await handleAdminCandidatesAction(
      { action: 'reset_password', candidate_id: CAND_ID, access_expires_at: '2026-12-10T00:00:00Z' },
      authFailDeps,
    );
    expect(failRes.status).toBe(400);
    expect(updateCandidate).not.toHaveBeenCalled();

    // Happy path with optional expiry extension
    const okDeps = makeDeps();
    const okRes = await handleAdminCandidatesAction(
      { action: 'reset_password', candidate_id: CAND_ID, access_expires_at: '2026-12-10T00:00:00Z' },
      okDeps,
    );
    expect(okRes.status).toBe(200);
    expect(okRes.body.password).toBe('Abcd-Efgh-2345');
    expect((okRes.body.candidate as Record<string, unknown>).access_expires_at).toBe('2026-12-10T00:00:00.000Z');
  });
});

describe('Edge Function CORS helper', () => {
  it('supports wildcard fallback with warning, single origin, and comma-separated origin matching', () => {
    const warn = vi.fn();
    warnIfCorsWildcard('test-fn', undefined, warn);
    expect(warn).toHaveBeenCalledTimes(1);

    expect(buildCorsHeaders('https://a.example', undefined)['Access-Control-Allow-Origin']).toBe('*');

    const allowed = 'https://org.github.io/, http://localhost:5173';
    expect(parseAllowedOrigins(allowed)).toEqual(['https://org.github.io', 'http://localhost:5173']);

    const matchedLocal = buildCorsHeaders('http://localhost:5173', allowed);
    expect(matchedLocal['Access-Control-Allow-Origin']).toBe('http://localhost:5173');
    expect(matchedLocal.Vary).toBe('Origin');

    const unmatched = buildCorsHeaders('https://evil.example', allowed);
    expect(unmatched['Access-Control-Allow-Origin']).toBe('https://org.github.io');
    expect(unmatched.Vary).toBe('Origin');

    const warnStrict = vi.fn();
    warnIfCorsWildcard('test-fn', allowed, warnStrict);
    expect(warnStrict).not.toHaveBeenCalled();
  });
});
