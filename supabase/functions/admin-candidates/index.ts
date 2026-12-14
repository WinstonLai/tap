// Supabase Edge Function: admin-only candidate account management.
// Actions:
//   create          { email, full_name, assessment_id, access_expires_at, access_starts_at? } -> { candidate, password }
//   reset_password  { candidate_id, access_expires_at? }                                      -> { candidate, password }
//   delete          { candidate_id }                                                          -> { ok }
//   ping            {}                                                                        -> { ok }
// Deploy: supabase functions deploy admin-candidates
import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': Deno.env.get('ALLOWED_ORIGIN') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '7200',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

function generatePassword(length = 12): string {
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return out.match(/.{1,4}/g)!.join('-');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  const authHeader = req.headers.get('Authorization') ?? '';
  const userClient = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } } });
  const [{ data: userData, error: userErr }, { data: adminRows, error: adminErr }] = await Promise.all([
    userClient.auth.getUser(),
    userClient.from('admins').select('user_id').limit(1),
  ]);
  if (userErr || !userData.user) return json({ error: 'Not signed in' }, 401);
  if (adminErr) return json({ error: adminErr.message }, 500);
  if (!adminRows?.length) return json({ error: 'Admin access required' }, 403);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return json({ error: 'JSON body must be an object' }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }

  try {
    switch (body.action) {
      case 'ping':
        return json({ ok: true });

      case 'create': {
        const email = String(body.email ?? '').trim().toLowerCase();
        const fullName = String(body.full_name ?? '').trim() || null;
        const assessmentId = String(body.assessment_id ?? '').trim();
        const expires = String(body.access_expires_at ?? '');
        const starts = String(body.access_starts_at ?? '');

        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'Invalid email' }, 400);
        if (!UUID.test(assessmentId)) return json({ error: 'Select a published assessment variation' }, 400);
        if (!expires || Number.isNaN(Date.parse(expires))) return json({ error: 'Invalid expiry' }, 400);
        if (starts && Number.isNaN(Date.parse(starts))) return json({ error: 'Invalid start time' }, 400);
        if (starts && Date.parse(starts) >= Date.parse(expires)) {
          return json({ error: 'The start time must be before the access expiry' }, 400);
        }

        const { data: assessment, error: aErr } = await admin
          .from('assessments')
          .select('id, status')
          .eq('id', assessmentId)
          .maybeSingle();
        if (aErr) return json({ error: aErr.message }, 500);
        if (!assessment) return json({ error: 'Assessment variation not found' }, 404);
        if (assessment.status !== 'published') {
          return json({ error: 'Candidates can only be assigned to a published assessment variation' }, 400);
        }

        const password = generatePassword();
        const { data: created, error: createErr } = await admin.auth.admin.createUser({
          email,
          password,
          email_confirm: true,
          user_metadata: { full_name: fullName, role: 'candidate' },
        });
        if (createErr) {
          const msg = /already|registered|exists/i.test(createErr.message)
            ? 'An account with this email already exists. Use "New password" on the existing candidate.'
            : createErr.message;
          return json({ error: msg }, 400);
        }

        const { data: candidate, error: insErr } = await admin
          .from('candidates')
          .insert({
            id: created.user.id,
            assessment_id: assessmentId,
            email,
            full_name: fullName,
            access_expires_at: new Date(expires).toISOString(),
            ...(starts ? { access_starts_at: new Date(starts).toISOString() } : {}),
            password_issued_at: new Date().toISOString(),
            created_by: userData.user.id,
          })
          .select()
          .single();
        if (insErr) {
          const { error: delErr } = await admin.auth.admin.deleteUser(created.user.id);
          if (delErr) {
            console.error(`[admin-candidates] failed to roll back orphaned auth user ${created.user.id}: ${delErr.message}`);
            return json(
              { error: `${insErr.message} (cleanup warning: orphaned auth user ${created.user.id} could not be removed)` },
              500,
            );
          }
          return json({ error: insErr.message }, 400);
        }
        return json({ candidate, password });
      }

      case 'reset_password': {
        const id = String(body.candidate_id ?? '');
        if (!UUID.test(id)) return json({ error: 'Invalid candidate id' }, 400);
        const { data: existing, error: lookupErr } = await admin
          .from('candidates')
          .select('id, access_starts_at')
          .eq('id', id)
          .maybeSingle();
        if (lookupErr) return json({ error: lookupErr.message }, 500);
        if (!existing) return json({ error: 'Candidate not found' }, 404);
        const { data: isAdmin, error: adminCheckErr } = await admin.from('admins').select('user_id').eq('user_id', id).maybeSingle();
        if (adminCheckErr) return json({ error: adminCheckErr.message }, 500);
        if (isAdmin) return json({ error: 'Cannot reset an admin account password here' }, 400);

        const nextExpiresRaw = body.access_expires_at ? String(body.access_expires_at) : '';
        if (nextExpiresRaw && Number.isNaN(Date.parse(nextExpiresRaw))) {
          return json({ error: 'Invalid expiry' }, 400);
        }
        if (nextExpiresRaw && existing.access_starts_at && Date.parse(existing.access_starts_at) >= Date.parse(nextExpiresRaw)) {
          return json({ error: 'Access expiry must be after the scheduled start time' }, 400);
        }

        // Update Auth password first so an Auth failure never silently extends an expired candidate's DB access window
        const password = generatePassword();
        const { error: updErr } = await admin.auth.admin.updateUserById(id, { password });
        if (updErr) return json({ error: updErr.message }, 400);

        const patch: Record<string, unknown> = { password_issued_at: new Date().toISOString() };
        if (nextExpiresRaw) {
          patch.access_expires_at = new Date(nextExpiresRaw).toISOString();
        }
        const { data: candidate, error } = await admin.from('candidates').update(patch).eq('id', id).select().single();
        if (error) return json({ error: `Password updated, but failed to update candidate metadata: ${error.message}` }, 500);
        return json({ candidate, password });
      }

      case 'delete': {
        const id = String(body.candidate_id ?? '');
        if (!UUID.test(id)) return json({ error: 'Invalid candidate id' }, 400);
        const { data: existing, error: lookupErr } = await admin.from('candidates').select('id').eq('id', id).maybeSingle();
        if (lookupErr) return json({ error: lookupErr.message }, 500);
        if (!existing) return json({ error: 'Candidate not found' }, 404);
        const { data: isAdmin, error: adminCheckErr } = await admin.from('admins').select('user_id').eq('user_id', id).maybeSingle();
        if (adminCheckErr) return json({ error: adminCheckErr.message }, 500);
        if (isAdmin) return json({ error: 'Cannot delete an admin account here' }, 400);
        const { error } = await admin.auth.admin.deleteUser(id);
        if (error) return json({ error: error.message }, 400);
        return json({ ok: true });
      }

      default:
        return json({ error: 'Unknown action' }, 400);
    }
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
