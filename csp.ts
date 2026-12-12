import { loadEnv, type Plugin } from 'vite';

/**
 * Content-Security-Policy for the production build, delivered as a <meta> tag because GitHub Pages cannot set
 * response headers. Because AI calls run inside Supabase Edge Functions on the same Supabase origin, no third-party
 * LLM host is ever needed in connect-src.
 */
export function buildCsp(supabaseUrl?: string): string {
  let supabase = 'https://*.supabase.co';
  try {
    if (supabaseUrl) supabase = new URL(supabaseUrl).origin;
  } catch {
    /* keep fallback */
  }
  return [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' ${supabase}`,
    "worker-src 'self' blob: data:",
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
      csp = buildCsp(process.env.VITE_SUPABASE_URL ?? fromFile);
    },
    transformIndexHtml() {
      return [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: csp }, injectTo: 'head-prepend' }];
    },
  };
}
