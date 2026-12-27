import { createClient } from '@supabase/supabase-js';
import { DATA_BUCKET } from '../../supabase/functions/_shared/ai/healthy365Domain';

export { DATA_BUCKET };

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(url && anonKey);

export const supabase = createClient(
  url || 'https://placeholder.supabase.co',
  anonKey || 'placeholder-anon-key',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
    },
  },
);

/**
 * Extracts a human-readable message from Supabase PostgREST, Auth, or Edge Function errors.
 * `supabase.functions.invoke` puts the response inside `error.context`.
 */
export async function errorMessage(err: unknown): Promise<string> {
  if (!err) return 'Unknown error';
  if (typeof err === 'string') return err;
  if (typeof err === 'object') {
    const e = err as { message?: unknown; context?: unknown; details?: unknown };
    if (e.context && typeof (e.context as Response).clone === 'function') {
      try {
        const res = (e.context as Response).clone();
        const text = await res.text();
        try {
          const parsed = JSON.parse(text) as { error?: unknown; message?: unknown };
          if (typeof parsed.error === 'string' && parsed.error) return parsed.error;
          if (typeof parsed.message === 'string' && parsed.message) return parsed.message;
        } catch {
          if (text.trim()) return text.trim().slice(0, 300);
        }
      } catch {
        // fall through to e.message
      }
    }
    if (typeof e.message === 'string' && e.message) return e.message;
    if (typeof e.details === 'string' && e.details) return e.details;
  }
  return String(err);
}
