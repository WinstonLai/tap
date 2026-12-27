// Shared CORS helpers for Supabase Edge Functions (pure Web TypeScript, testable in Vitest).

const BASE_CORS_HEADERS = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '7200',
} as const;

function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, '');
}

let cachedRaw: string | undefined;
let cachedOrigins: readonly string[] = [];

function getAllowedOrigins(raw: string | undefined): readonly string[] {
  if (!raw) return [];
  if (raw === cachedRaw) return cachedOrigins;
  const parsed = raw
    .split(',')
    .map(normalizeOrigin)
    .filter((o) => o.length > 0);
  cachedRaw = raw;
  cachedOrigins = parsed;
  return parsed;
}

/** Parses a comma-separated ALLOWED_ORIGIN secret into normalized origins. */
export function parseAllowedOrigins(raw: string | undefined): string[] {
  return [...getAllowedOrigins(raw)];
}

/**
 * Builds CORS headers for a request.
 * - Unset / empty / `*` -> wildcard `*` (compatible with unconfigured deployments).
 * - Single or comma-separated origins -> reflects matching request Origin with `Vary: Origin`,
 *   otherwise returns the primary configured origin (never falling back to `*`).
 */
export function buildCorsHeaders(
  requestOrigin: string | null | undefined,
  allowedOriginEnv: string | undefined,
): Record<string, string> {
  const configured = getAllowedOrigins(allowedOriginEnv);
  if (configured.length === 0 || configured.includes('*')) {
    return {
      ...BASE_CORS_HEADERS,
      'Access-Control-Allow-Origin': '*',
    };
  }

  const normalizedReq = requestOrigin ? normalizeOrigin(requestOrigin) : '';
  const matched = normalizedReq && configured.includes(normalizedReq) ? normalizedReq : configured[0];
  return {
    ...BASE_CORS_HEADERS,
    'Access-Control-Allow-Origin': matched,
    Vary: 'Origin',
  };
}

/** Logs a one-time warning at Edge Function boot if ALLOWED_ORIGIN is unset or wildcard. */
export function warnIfCorsWildcard(
  fnName: string,
  allowedOriginEnv: string | undefined,
  warn: (msg: string) => void = console.warn,
): void {
  const configured = getAllowedOrigins(allowedOriginEnv);
  if (configured.length === 0 || configured.includes('*')) {
    warn(
      `[${fnName}] ALLOWED_ORIGIN secret is not restricted (defaulting to "*"). Set ALLOWED_ORIGIN to your portal origin(s) in Supabase secrets for production.`,
    );
  }
}
