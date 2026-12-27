// Shared Deno Edge Function bootstrap for admin-only JSON endpoints.
// Kept separate from pure Web-standard TypeScript modules so SPA/CLI builds never pull in Deno globals.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { buildCorsHeaders, warnIfCorsWildcard } from './cors.ts';

export interface AdminEdgeContext {
  admin: SupabaseClient;
  userId: string;
  body: Record<string, unknown>;
  json: (payload: unknown, status?: number) => Response;
}

export function serveAdminJson(
  fnName: string,
  handler: (ctx: AdminEdgeContext) => Promise<Response>,
): void {
  const allowedOriginEnv = Deno.env.get('ALLOWED_ORIGIN');
  warnIfCorsWildcard(fnName, allowedOriginEnv);

  Deno.serve(async (req) => {
    const corsHeaders = buildCorsHeaders(req.headers.get('Origin'), allowedOriginEnv);
    const json = (payload: unknown, status = 200) =>
      new Response(JSON.stringify(payload), {
        status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });

    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

    const authHeader = (req.headers.get('Authorization') ?? '').trim();
    if (!authHeader) return json({ error: 'Not signed in' }, 401);

    const url = Deno.env.get('SUPABASE_URL')!;
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    const userClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData.user) return json({ error: 'Not signed in' }, 401);

    const { data: adminRow, error: adminErr } = await userClient
      .from('admins')
      .select('user_id')
      .eq('user_id', userData.user.id)
      .maybeSingle();
    if (adminErr) return json({ error: adminErr.message }, 500);
    if (!adminRow) return json({ error: 'Admin access required' }, 403);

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

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    return handler({ admin, userId: userData.user.id, body, json });
  });
}
