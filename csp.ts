import { loadEnv, type Plugin } from 'vite';

/**
 * Validates the configured Supabase URL for production CSP generation.
 * Fails fast on missing, empty, or unsafe URLs so production builds never open wildcard connect-src.
 */
function resolveSupabaseOrigin(supabaseUrl?: string): string {
  const trimmed = (supabaseUrl ?? '').trim();
  if (!trimmed) {
    throw new Error(
      'Missing VITE_SUPABASE_URL for production build. Set VITE_SUPABASE_URL to your https://<project>.supabase.co URL before running `vite build`.',
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid VITE_SUPABASE_URL "${trimmed}". Expected a valid https:// URL.`);
  }
  const isLocalHttp =
    parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  if ((parsed.protocol !== 'https:' && !isLocalHttp) || !parsed.origin || parsed.origin === 'null') {
    throw new Error(
      `Unsupported VITE_SUPABASE_URL "${trimmed}". Must use https:// (or http://localhost for local testing).`,
    );
  }
  return parsed.origin;
}

/**
 * Content-Security-Policy for the production build, delivered as a <meta> tag because GitHub Pages cannot set
 * response headers. Because AI calls run inside Supabase Edge Functions on the same Supabase origin, no third-party
 * LLM host is ever needed in connect-src.
 */
export function buildCsp(supabaseUrl?: string): string {
  const supabase = resolveSupabaseOrigin(supabaseUrl);
  return [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' ${supabase}`,
    "worker-src 'self' blob:",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

/** Injects the CSP meta tag into index.html for `vite build` only (it would break Vite dev HMR). */
export function cspPlugin(): Plugin {
  let csp = '';
  return {
    name: 'inject-csp',
    apply: 'build',
    configResolved(config) {
      const fromFile = loadEnv(config.mode, config.root, 'VITE_').VITE_SUPABASE_URL;
      const resolvedUrl = process.env.VITE_SUPABASE_URL?.trim() || fromFile?.trim();
      csp = buildCsp(resolvedUrl);
    },
    transformIndexHtml() {
      return [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: csp }, injectTo: 'head-prepend' }];
    },
  };
}
