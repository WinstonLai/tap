// Pure action handler & validation core for the `admin-candidates` Edge Function.
// Kept pure TypeScript (Web crypto only, zero Deno globals) so Vitest can test every branch directly.

import { UUID_RE } from '../ai/healthy365Domain.ts';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function generatePassword(length = 12): string {
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return out.match(/.{1,4}/g)?.join('-') ?? out;
}

export interface AdminCandidatesDeps {
  actorUserId: string;
  nowIso?: () => string;
  passwordGenerator?: () => string;
  findAssessment: (id: string) => Promise<{ data: { id: string; status: string } | null; error: { message: string } | null }>;
  createAuthUser: (args: {
    email: string;
    password: string;
    fullName: string | null;
  }) => Promise<{ data: { user: { id: string } } | null; error: { message: string } | null }>;
  insertCandidate: (row: {
    id: string;
    assessment_id: string;
    email: string;
    full_name: string | null;
    access_expires_at: string;
    access_starts_at?: string;
    password_issued_at: string;
    created_by: string;
  }) => Promise<{ data: Record<string, unknown> | null; error: { message: string } | null }>;
  deleteAuthUser: (id: string) => Promise<{ error: { message: string } | null }>;
  findCandidate: (id: string) => Promise<{
    data: { id: string; access_starts_at?: string | null } | null;
    error: { message: string } | null;
  }>;
  isAdminUser: (id: string) => Promise<{ isAdmin: boolean; error: { message: string } | null }>;
  updateAuthPassword: (id: string, password: string) => Promise<{ error: { message: string } | null }>;
  updateCandidate: (
    id: string,
    patch: Record<string, unknown>,
  ) => Promise<{ data: Record<string, unknown> | null; error: { message: string } | null }>;
  logError?: (msg: string) => void;
}

export interface ActionResult {
  status: number;
  body: Record<string, unknown>;
}

export async function handleAdminCandidatesAction(
  body: Record<string, unknown>,
  deps: AdminCandidatesDeps,
): Promise<ActionResult> {
  const nowIso = deps.nowIso ?? (() => new Date().toISOString());
  const nextPassword = deps.passwordGenerator ?? (() => generatePassword());
  const logError = deps.logError ?? console.error;

  switch (body.action) {
    case 'ping':
      return { status: 200, body: { ok: true } };

    case 'create': {
      const email = String(body.email ?? '').trim().toLowerCase();
      const fullName = String(body.full_name ?? '').trim() || null;
      const assessmentId = String(body.assessment_id ?? '').trim();
      const expires = String(body.access_expires_at ?? '');
      const starts = String(body.access_starts_at ?? '');

      if (!EMAIL_RE.test(email)) return { status: 400, body: { error: 'Invalid email' } };
      if (!UUID_RE.test(assessmentId)) {
        return { status: 400, body: { error: 'Select a published assessment variation' } };
      }
      const expiresMs = expires ? Date.parse(expires) : Number.NaN;
      if (Number.isNaN(expiresMs)) return { status: 400, body: { error: 'Invalid expiry' } };
      const startsMs = starts ? Date.parse(starts) : Number.NaN;
      if (starts && Number.isNaN(startsMs)) return { status: 400, body: { error: 'Invalid start time' } };
      if (starts && startsMs >= expiresMs) {
        return { status: 400, body: { error: 'The start time must be before the access expiry' } };
      }

      const { data: assessment, error: aErr } = await deps.findAssessment(assessmentId);
      if (aErr) return { status: 500, body: { error: aErr.message } };
      if (!assessment) return { status: 404, body: { error: 'Assessment variation not found' } };
      if (assessment.status !== 'published') {
        return { status: 400, body: { error: 'Candidates can only be assigned to a published assessment variation' } };
      }

      const password = nextPassword();
      const { data: created, error: createErr } = await deps.createAuthUser({ email, password, fullName });
      if (createErr || !created?.user) {
        const raw = createErr?.message ?? 'Failed to create auth user';
        const msg = /already|registered|exists/i.test(raw)
          ? 'An account with this email already exists. Use "New password" on the existing candidate.'
          : raw;
        return { status: 400, body: { error: msg } };
      }

      const { data: candidate, error: insErr } = await deps.insertCandidate({
        id: created.user.id,
        assessment_id: assessmentId,
        email,
        full_name: fullName,
        access_expires_at: new Date(expiresMs).toISOString(),
        ...(starts ? { access_starts_at: new Date(startsMs).toISOString() } : {}),
        password_issued_at: nowIso(),
        created_by: deps.actorUserId,
      });
      if (insErr || !candidate) {
        const insMessage = insErr?.message ?? 'Failed to insert candidate row';
        const { error: delErr } = await deps.deleteAuthUser(created.user.id);
        if (delErr) {
          logError(`[admin-candidates] failed to roll back orphaned auth user ${created.user.id}: ${delErr.message}`);
          return {
            status: 500,
            body: {
              error: `${insMessage} (cleanup warning: orphaned auth user ${created.user.id} could not be removed)`,
            },
          };
        }
        return { status: 400, body: { error: insMessage } };
      }
      return { status: 200, body: { candidate, password } };
    }

    case 'reset_password': {
      const id = String(body.candidate_id ?? '');
      if (!UUID_RE.test(id)) return { status: 400, body: { error: 'Invalid candidate id' } };
      const [{ data: existing, error: lookupErr }, { isAdmin, error: adminCheckErr }] = await Promise.all([
        deps.findCandidate(id),
        deps.isAdminUser(id),
      ]);
      if (lookupErr) return { status: 500, body: { error: lookupErr.message } };
      if (!existing) return { status: 404, body: { error: 'Candidate not found' } };
      if (adminCheckErr) return { status: 500, body: { error: adminCheckErr.message } };
      if (isAdmin) return { status: 400, body: { error: 'Cannot reset an admin account password here' } };

      const nextExpiresRaw = body.access_expires_at ? String(body.access_expires_at) : '';
      const nextExpiresMs = nextExpiresRaw ? Date.parse(nextExpiresRaw) : Number.NaN;
      if (nextExpiresRaw && Number.isNaN(nextExpiresMs)) {
        return { status: 400, body: { error: 'Invalid expiry' } };
      }
      if (nextExpiresRaw && existing.access_starts_at && Date.parse(existing.access_starts_at) >= nextExpiresMs) {
        return { status: 400, body: { error: 'Access expiry must be after the scheduled start time' } };
      }

      // Update Auth password first so an Auth failure never silently extends a candidate's DB access window
      const password = nextPassword();
      const { error: updErr } = await deps.updateAuthPassword(id, password);
      if (updErr) return { status: 400, body: { error: updErr.message } };

      const patch: Record<string, unknown> = { password_issued_at: nowIso() };
      if (nextExpiresRaw) {
        patch.access_expires_at = new Date(nextExpiresMs).toISOString();
      }
      const { data: candidate, error } = await deps.updateCandidate(id, patch);
      if (error || !candidate) {
        return {
          status: 500,
          body: { error: `Password updated, but failed to update candidate metadata: ${error?.message ?? 'unknown error'}` },
        };
      }
      return { status: 200, body: { candidate, password } };
    }

    case 'delete': {
      const id = String(body.candidate_id ?? '');
      if (!UUID_RE.test(id)) return { status: 400, body: { error: 'Invalid candidate id' } };
      const [{ data: existing, error: lookupErr }, { isAdmin, error: adminCheckErr }] = await Promise.all([
        deps.findCandidate(id),
        deps.isAdminUser(id),
      ]);
      if (lookupErr) return { status: 500, body: { error: lookupErr.message } };
      if (!existing) return { status: 404, body: { error: 'Candidate not found' } };
      if (adminCheckErr) return { status: 500, body: { error: adminCheckErr.message } };
      if (isAdmin) return { status: 400, body: { error: 'Cannot delete an admin account here' } };

      const { error } = await deps.deleteAuthUser(id);
      if (error) return { status: 400, body: { error: error.message } };
      return { status: 200, body: { ok: true } };
    }

    default:
      return { status: 400, body: { error: 'Unknown action' } };
  }
}
