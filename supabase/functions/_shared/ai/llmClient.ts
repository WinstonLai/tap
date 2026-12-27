// Provider-agnostic LLM client (Gemini default, OpenAI, Anthropic) using standard Web fetch.
// Works identically in Supabase Deno Edge Functions and Node 24 CLI scripts.

import type { AiProviderName } from './healthy365Domain.ts';

export interface LlmConfig {
  provider: AiProviderName;
  apiKey: string;
  model?: string;
  temperature?: number;
  jsonSchema?: Record<string, unknown>;
  timeoutMs?: number;
  /** Optional absolute epoch-ms deadline shared across retries/fallbacks & multi-stage calls. */
  deadlineMs?: number;
  /** Optional parent AbortSignal to cancel in-flight LLM requests. */
  signal?: AbortSignal;
  /** Disable Gemini fallback model cascade (e.g. for targeted repair passes). */
  disableFallbacks?: boolean;
}

export class LlmTimeoutError extends Error {
  readonly isTimeout = true;
  constructor(message: string) {
    super(message);
    this.name = 'LlmTimeoutError';
  }
}

export const MIN_ATTEMPT_BUDGET_MS = 15_000;
export const DEFAULT_SINGLE_ATTEMPT_TIMEOUT_MS = 120_000;
export const GEMINI_FALLBACK_PER_ATTEMPT_MS = 85_000;

export interface LlmCompletionResult {
  provider: AiProviderName;
  model: string;
  rawText: string;
}

export const DEFAULT_MODELS: Record<AiProviderName, string> = {
  gemini: 'gemini-3.6-flash',
  openai: 'gpt-4.1-mini',
  anthropic: 'claude-sonnet-5-5',
};

export const GEMINI_FALLBACK_MODELS = ['gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'] as const;

function isHexChar(code: number): boolean {
  return (code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x46) || (code >= 0x61 && code <= 0x66);
}

function isFourHexDigits(input: string, start: number): boolean {
  return (
    start + 4 <= input.length &&
    isHexChar(input.charCodeAt(start)) &&
    isHexChar(input.charCodeAt(start + 1)) &&
    isHexChar(input.charCodeAt(start + 2)) &&
    isHexChar(input.charCodeAt(start + 3))
  );
}

/** Repairs common LLM JSON syntax slips (unescaped regex backslashes like \d/\s/\w/\., raw control chars in strings, trailing commas). */
function sanitizeLlmJson(input: string): string {
  const parts: string[] = [];
  let chunkStart = 0;
  let inString = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (!inString) {
      if (ch === '"') {
        inString = true;
      } else if (ch === ',') {
        let j = i + 1;
        while (j < input.length && /\s/.test(input[j])) j++;
        if (input[j] === '}' || input[j] === ']') {
          if (chunkStart < i) parts.push(input.slice(chunkStart, i));
          chunkStart = i + 1;
        }
      }
      continue;
    }

    if (ch === '"') {
      inString = false;
    } else if (ch === '\\') {
      const next = input[i + 1];
      if (next && '"\\/bfnrt'.includes(next)) {
        i++;
      } else if (next === 'u' && isFourHexDigits(input, i + 2)) {
        i += 5;
      } else {
        // Invalid JSON escape (e.g. \d, \s, \w, \., \() — preserve as literal backslash.
        if (chunkStart < i) parts.push(input.slice(chunkStart, i));
        parts.push('\\\\');
        chunkStart = i + 1;
      }
    } else {
      const code = ch.charCodeAt(0);
      if (code < 0x20) {
        if (chunkStart < i) parts.push(input.slice(chunkStart, i));
        if (ch === '\n') parts.push('\\n');
        else if (ch === '\r') parts.push('\\r');
        else if (ch === '\t') parts.push('\\t');
        else parts.push(`\\u${code.toString(16).padStart(4, '0')}`);
        chunkStart = i + 1;
      }
    }
  }
  if (chunkStart === 0) return input;
  if (chunkStart < input.length) parts.push(input.slice(chunkStart));
  return parts.join('');
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function tryParseJson<T>(text: string): { ok: true; value: T } | { ok: false; err: string } {
  try {
    const parsed = JSON.parse(text);
    if (!isPlainObject(parsed)) return { ok: false, err: 'Top-level JSON value must be an object' };
    return { ok: true, value: parsed as T };
  } catch (e1) {
    try {
      const parsed = JSON.parse(sanitizeLlmJson(text));
      if (!isPlainObject(parsed)) return { ok: false, err: 'Top-level JSON value must be an object' };
      return { ok: true, value: parsed as T };
    } catch (e2) {
      const msg = e2 instanceof Error ? e2.message : String(e1);
      return { ok: false, err: msg };
    }
  }
}

/** Finds candidate top-level `{ ... }` JSON object slices while respecting string literals and escapes. */
function findBalancedJsonObjects(text: string): string[] {
  const slices: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === '}' && depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        slices.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return slices;
}

/** Extracts a JSON object from raw LLM output (handles bare JSON, outer ```json fences, embedded code blocks, and common escape slips). */
export function extractJsonObject<T = unknown>(rawText: string): T {
  const trimmed = rawText.trim();
  let lastErr = 'Empty response';
  const tried = new Set<string>();
  const attempt = (slice: string): { ok: true; value: T } | { ok: false } => {
    if (tried.has(slice)) return { ok: false };
    tried.add(slice);
    const res = tryParseJson<T>(slice);
    if (res.ok) return res;
    lastErr = res.err;
    return { ok: false };
  };

  // 1. Parse bare JSON first so markdown code fences INSIDE string values (e.g. ```sql ... ```) are never misread.
  const direct = attempt(trimmed);
  if (direct.ok) return direct.value;

  // 2. Strip outer markdown code fence only when the entire response is wrapped in one.
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*)\s*```$/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  if (fenceMatch) {
    const fenced = attempt(candidate);
    if (fenced.ok) return fenced.value;
  }

  // 3. Fallback: try balanced `{ ... }` objects (largest first so commentary like `{user_id}` never breaks extraction)
  const balanced = findBalancedJsonObjects(candidate).sort((a, b) => b.length - a.length);
  for (const slice of balanced) {
    const parsed = attempt(slice);
    if (parsed.ok) return parsed.value;
  }

  // 4. Last resort: outermost `{ ... }`
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start >= 0 && end > start) {
    const sliced = attempt(candidate.slice(start, end + 1));
    if (sliced.ok) return sliced.value;
  }

  const posMatch = lastErr.match(/position\s+(\d+)/i);
  const pos = posMatch ? Number(posMatch[1]) : -1;
  const excerpt =
    pos >= 0
      ? candidate.slice(Math.max(0, pos - 40), pos + 40).replace(/\s+/g, ' ')
      : `${candidate.slice(0, 60)} … ${candidate.slice(-60)}`.replace(/\s+/g, ' ');
  throw new Error(`LLM response did not contain valid JSON (length=${trimmed.length}, ${lastErr}; near: "${excerpt}").`);
}

export function redactSecrets(message: string, secrets: readonly string[]): string {
  let out = message.replace(/([?&]key=)[^&\s)]+/gi, '$1[REDACTED]');
  for (const secret of secrets) {
    if (secret && secret.length >= 6) {
      out = out.split(secret).join('[REDACTED]');
      const encoded = encodeURIComponent(secret);
      if (encoded !== secret) out = out.split(encoded).join('[REDACTED]');
    }
  }
  return out;
}

function redactSecret(message: string, secret: string): string {
  return redactSecrets(message, [secret]);
}

/** Resolves model precedence: explicit override -> `<PROVIDER>_MODEL` -> `AI_MODEL` (only for default provider) -> `DEFAULT_MODELS`. */
export function resolveProviderModel(
  provider: AiProviderName,
  envDefaultProvider: string,
  getEnv: (name: string) => string | undefined,
  explicitModel?: string,
): string {
  const trimmedExplicit = explicitModel?.trim();
  if (trimmedExplicit) return trimmedExplicit;
  const providerModelEnv = getEnv(`${provider.toUpperCase()}_MODEL`)?.trim();
  const genericModelEnv = provider === envDefaultProvider ? getEnv('AI_MODEL')?.trim() : undefined;
  return providerModelEnv || genericModelEnv || DEFAULT_MODELS[provider];
}

function buildAttemptSignal(
  attemptMs: number,
  parentSignal?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void; didTimeout: () => boolean } {
  const controller = new AbortController();
  let timedOut = false;
  const onParentAbort = () => {
    controller.abort(parentSignal?.reason ?? new LlmTimeoutError('LLM request aborted by deadline'));
  };
  if (parentSignal) {
    if (parentSignal.aborted) {
      onParentAbort();
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new LlmTimeoutError(`LLM request timed out after ${Math.round(attemptMs / 1000)}s`));
  }, Math.max(1, attemptMs));

  return {
    signal: controller.signal,
    didTimeout: () => timedOut || Boolean(parentSignal?.aborted),
    cleanup: () => {
      clearTimeout(timer);
      if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
    },
  };
}

function resolveAttemptTimeout(
  perAttemptCapMs: number | undefined,
  deadlineMs: number | undefined,
  parentSignal: AbortSignal | undefined,
  label: string,
): number {
  if (parentSignal?.aborted) {
    throw new LlmTimeoutError(`${label} cancelled because the overall time budget expired.`);
  }
  if (deadlineMs === undefined) {
    return perAttemptCapMs ?? DEFAULT_SINGLE_ATTEMPT_TIMEOUT_MS;
  }
  const remaining = deadlineMs - Date.now();
  if (remaining < MIN_ATTEMPT_BUDGET_MS) {
    throw new LlmTimeoutError(
      `${label} skipped: only ${Math.max(0, Math.round(remaining / 1000))}s remaining in the overall time budget.`,
    );
  }
  return perAttemptCapMs !== undefined ? Math.min(perAttemptCapMs, remaining) : remaining;
}

async function runSingleModelJsonRequest(opts: {
  provider: 'openai' | 'anthropic';
  label: 'OpenAI' | 'Anthropic';
  model: string;
  apiKey: string;
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  explicitTimeoutMs?: number;
  deadlineMs?: number;
  signal?: AbortSignal;
  fetchImpl: typeof fetch;
  extractText: (data: unknown) => string;
}): Promise<LlmCompletionResult> {
  const attemptMs = resolveAttemptTimeout(
    opts.explicitTimeoutMs,
    opts.deadlineMs,
    opts.signal,
    `${opts.label} (${opts.model})`,
  );
  const attempt = buildAttemptSignal(attemptMs, opts.signal);
  let res: Response;
  try {
    res = await opts.fetchImpl(opts.url, {
      method: 'POST',
      signal: attempt.signal,
      headers: opts.headers,
      body: JSON.stringify(opts.body),
    });
  } catch (err) {
    const timedOut = attempt.didTimeout() || err instanceof LlmTimeoutError;
    attempt.cleanup();
    const msg = `${opts.label} request failed: ${redactSecret(err instanceof Error ? err.message : String(err), opts.apiKey)}`;
    if (timedOut) throw new LlmTimeoutError(msg);
    throw new Error(msg);
  }
  try {
    if (!res.ok) {
      const errText = redactSecret(await res.text(), opts.apiKey);
      const msg = `${opts.label} API error (${res.status}): ${errText.slice(0, 400)}`;
      if (res.status === 504) throw new LlmTimeoutError(msg);
      throw new Error(msg);
    }
    const data: unknown = await res.json();
    const rawText = opts.extractText(data);
    return { provider: opts.provider, model: opts.model, rawText };
  } catch (err) {
    if (attempt.didTimeout() && !(err instanceof LlmTimeoutError)) {
      throw new LlmTimeoutError(`${opts.label} request timed out while reading response (${opts.model}).`);
    }
    throw err;
  } finally {
    attempt.cleanup();
  }
}

export async function callLlmJson(
  config: LlmConfig,
  systemPrompt: string,
  userPrompt: string,
  fetchImpl: typeof fetch = fetch,
): Promise<LlmCompletionResult> {
  const model = config.model || DEFAULT_MODELS[config.provider];
  const temperature = config.temperature ?? 0.5;
  const explicitTimeoutMs = config.timeoutMs;

  if (!config.apiKey) {
    throw new Error(`Missing API key for provider "${config.provider}".`);
  }

  if (config.provider === 'gemini') {
    const requestedModel = model.replace(/^models\//, '');
    const modelsToTry =
      !config.disableFallbacks && (!config.model || requestedModel === DEFAULT_MODELS.gemini)
        ? [requestedModel, ...GEMINI_FALLBACK_MODELS.filter((m) => m !== requestedModel)]
        : [requestedModel];
    const hasBudgetForFallback = () =>
      !config.signal?.aborted &&
      (config.deadlineMs === undefined || config.deadlineMs - Date.now() >= MIN_ATTEMPT_BUDGET_MS);

    let lastError = 'Gemini request failed.';
    let lastTimedOut = false;
    for (let idx = 0; idx < modelsToTry.length; idx++) {
      const geminiModel = modelsToTry[idx];
      const hasFallback = idx < modelsToTry.length - 1;
      // When cascading across multiple Gemini models under a shared deadline, cap non-final
      // attempts so a hung primary still leaves budget for a fallback inside the Edge Function
      // limit, while single-model and final attempts can use the full remaining deadline budget.
      const perAttemptCap =
        explicitTimeoutMs ?? (hasFallback && config.deadlineMs !== undefined ? GEMINI_FALLBACK_PER_ATTEMPT_MS : undefined);
      const attemptMs = resolveAttemptTimeout(
        perAttemptCap,
        config.deadlineMs,
        config.signal,
        `Gemini (${geminiModel})`,
      );
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent`;
      const attempt = buildAttemptSignal(attemptMs, config.signal);
      let res: Response;
      try {
        res = await fetchImpl(endpoint, {
          method: 'POST',
          signal: attempt.signal,
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': config.apiKey,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: {
              temperature,
              maxOutputTokens: 32768,
              responseMimeType: 'application/json',
              ...(config.jsonSchema ? { responseJsonSchema: config.jsonSchema } : {}),
              ...(/^gemini-3/i.test(geminiModel)
                ? { thinkingConfig: { thinkingLevel: 'low' } }
                : /^gemini-2\.5-(flash|pro)/i.test(geminiModel)
                  ? { thinkingConfig: { thinkingBudget: 1024 } }
                  : {}),
            },
          }),
        });
      } catch (err) {
        const timedOut = attempt.didTimeout() || err instanceof LlmTimeoutError;
        attempt.cleanup();
        lastTimedOut = timedOut;
        const msg = redactSecret(err instanceof Error ? err.message : String(err), config.apiKey);
        lastError = `Gemini request failed (${geminiModel}): ${msg}`;
        if (hasFallback && hasBudgetForFallback()) {
          console.warn(`[llm] ${lastError}; falling back to ${modelsToTry[idx + 1]}`);
          continue;
        }
        if (timedOut) throw new LlmTimeoutError(lastError);
        throw new Error(lastError);
      }
      try {
        if (!res.ok) {
          const errText = redactSecret(await res.text(), config.apiKey);
          lastError = `Gemini API error (${res.status}): ${errText.slice(0, 400)}`;
          lastTimedOut = res.status === 504;
          // On transient capacity/rate-limit/5xx spikes, try the next fallback model if time budget allows.
          if (
            (res.status === 429 || res.status === 500 || res.status === 502 || res.status === 503 || res.status === 504) &&
            hasFallback &&
            hasBudgetForFallback()
          ) {
            console.warn(`[llm] ${geminiModel} returned HTTP ${res.status}; falling back to ${modelsToTry[idx + 1]}`);
            continue;
          }
          if (res.status === 504) throw new LlmTimeoutError(lastError);
          throw new Error(lastError);
        }
        const data = (await res.json()) as {
          candidates?: Array<{
            finishReason?: string;
            content?: { parts?: Array<{ text?: string; thought?: boolean }> };
          }>;
        };
        const candidate = data.candidates?.[0];
        const rawText =
          candidate?.content?.parts
            ?.filter((p) => !p.thought)
            .map((p) => p.text ?? '')
            .join('') ?? '';
        if (!rawText) throw new Error('Gemini returned an empty response.');
        if (candidate?.finishReason === 'MAX_TOKENS') {
          throw new Error(`Gemini (${geminiModel}) hit MAX_TOKENS before completing the JSON response. Try fewer questions or retry.`);
        }
        return { provider: 'gemini', model: geminiModel, rawText };
      } catch (err) {
        const timedOut = attempt.didTimeout() || err instanceof LlmTimeoutError;
        const msg = redactSecret(err instanceof Error ? err.message : String(err), config.apiKey);
        const isStreamOrTimeoutFailure = timedOut || err instanceof TypeError || /aborted|network|stream|body/i.test(msg);
        if (isStreamOrTimeoutFailure) {
          lastTimedOut = timedOut;
          lastError = timedOut
            ? `Gemini request timed out while reading response (${geminiModel}).`
            : `Gemini response read failed (${geminiModel}): ${msg}`;
          if (hasFallback && hasBudgetForFallback()) {
            console.warn(`[llm] ${lastError}; falling back to ${modelsToTry[idx + 1]}`);
            continue;
          }
          if (timedOut) throw new LlmTimeoutError(lastError);
        }
        throw err;
      } finally {
        attempt.cleanup();
      }
    }
    if (lastTimedOut) throw new LlmTimeoutError(lastError);
    throw new Error(lastError);
  }

  if (config.provider === 'openai') {
    return runSingleModelJsonRequest({
      provider: 'openai',
      label: 'OpenAI',
      model,
      apiKey: config.apiKey,
      url: 'https://api.openai.com/v1/chat/completions',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: {
        model,
        temperature,
        max_completion_tokens: 16384,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      },
      explicitTimeoutMs,
      deadlineMs: config.deadlineMs,
      signal: config.signal,
      fetchImpl,
      extractText: (raw) => {
        const data = raw as { choices?: Array<{ finish_reason?: string; message?: { content?: string } }> };
        const choice = data.choices?.[0];
        const rawText = choice?.message?.content ?? '';
        if (!rawText) throw new Error('OpenAI returned an empty response.');
        if (choice?.finish_reason === 'length') {
          throw new Error(`OpenAI (${model}) hit max token limit before completing the JSON response. Try fewer questions or retry.`);
        }
        return rawText;
      },
    });
  }

  if (config.provider === 'anthropic') {
    return runSingleModelJsonRequest({
      provider: 'anthropic',
      label: 'Anthropic',
      model,
      apiKey: config.apiKey,
      url: 'https://api.anthropic.com/v1/messages',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: {
        model,
        max_tokens: 16000,
        temperature,
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }],
      },
      explicitTimeoutMs,
      deadlineMs: config.deadlineMs,
      signal: config.signal,
      fetchImpl,
      extractText: (raw) => {
        const data = raw as { stop_reason?: string; content?: Array<{ type?: string; text?: string }> };
        const rawText = data.content?.filter((c) => c.type === 'text').map((c) => c.text ?? '').join('') ?? '';
        if (!rawText) throw new Error('Anthropic returned an empty response.');
        if (data.stop_reason === 'max_tokens') {
          throw new Error(`Anthropic (${model}) hit max_tokens before completing the JSON response. Try fewer questions or retry.`);
        }
        return rawText;
      },
    });
  }

  throw new Error(`Unsupported AI provider: ${String(config.provider)}`);
}
