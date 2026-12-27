// Supabase Edge Function: admin-only candidate account management.
// Actions:
//   create          { email, full_name, assessment_id, access_expires_at, access_starts_at? } -> { candidate, password }
//   reset_password  { candidate_id, access_expires_at? }                                      -> { candidate, password }
//   delete          { candidate_id }                                                          -> { ok }
//   ping            {}                                                                        -> { ok }
// Deploy: supabase functions deploy admin-candidates
import { handleAdminCandidatesAction } from '../_shared/candidates/adminCandidatesHandler.ts';
import { serveAdminJson } from '../_shared/serveAdminJson.ts';

serveAdminJson('admin-candidates', async ({ admin, userId, body, json }) => {
  try {
    const result = await handleAdminCandidatesAction(body, {
      actorUserId: userId,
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
