// Supabase Edge Function: admin-only candidate account management.
// Actions:
//   create          { email, full_name, assessment_id, access_expires_at, access_starts_at? } -> { candidate, password }
//   reset_password  { candidate_id, access_expires_at? }                                      -> { candidate, password }
//   delete          { candidate_id }                                                          -> { ok }
//   ping            {}                                                                        -> { ok }
// Deploy: supabase functions deploy admin-candidates
import { createClient } from 'npm:@supabase/supabase-js@2';
import { buildCorsHeaders, warnIfCorsWildcard } from '../_shared/ai/cors.ts';
import { handleAdminCandidatesAction } from '../_shared/ai/adminCandidatesCore.ts';

const ALLOWED_ORIGIN_ENV = Deno.env.get('ALLOWED_ORIGIN');
warnIfCorsWildcard('admin-candidates', ALLOWED_ORIGIN_ENV);

Deno.serve(async (req) => {
  const corsHeaders = buildCorsHeaders(req.headers.get('Origin'), ALLOWED_ORIGIN_ENV);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  const authHeader = req.headers.get('Authorization') ?? '';
  const userClient = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } } });
  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData.user) return json({ error: 'Not signed in' }, 401);
  const { data: adminRow, error: adminErr } = await userClient
    .from('admins')
    .select('user_id')
    .eq('user_id', userData.user.id)
    .maybeSingle();
  if (adminErr) return json({ error: adminErr.message }, 500);
  if (!adminRow) return json({ error: 'Admin access required' }, 403);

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
    const result = await handleAdminCandidatesAction(body, {
      actorUserId: userData.user.id,
      findAssessment: async (id) => {
        const { data, error } = await admin.from('assessments').select('id, status').eq('id', id).maybeSingle();
        return { data, error };
      },
      createAuthUser: async ({ email, password, fullName }) => {
        const { data, error } = await admin.auth.admin.createUser({
          email,
          password,
          email_confirm: true,
          user_metadata: { full_name: fullName, role: 'candidate' },
        });
        return { data: data?.user ? { user: { id: data.user.id } } : null, error };
      },
      insertCandidate: async (row) => {
        const { data, error } = await admin.from('candidates').insert(row).select().single();
        return { data: (data as Record<string, unknown> | null) ?? null, error };
      },
      deleteAuthUser: async (id) => {
        const { error } = await admin.auth.admin.deleteUser(id);
        return { error };
      },
      findCandidate: async (id) => {
        const { data, error } = await admin
          .from('candidates')
          .select('id, access_starts_at')
          .eq('id', id)
          .maybeSingle();
        return { data, error };
      },
      isAdminUser: async (id) => {
        const { data, error } = await admin.from('admins').select('user_id').eq('user_id', id).maybeSingle();
        return { isAdmin: Boolean(data), error };
      },
      updateAuthPassword: async (id, password) => {
        const { error } = await admin.auth.admin.updateUserById(id, { password });
        return { error };
      },
      updateCandidate: async (id, patch) => {
        const { data, error } = await admin.from('candidates').update(patch).eq('id', id).select().single();
        return { data: (data as Record<string, unknown> | null) ?? null, error };
      },
    });
    return json(result.body, result.status);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
