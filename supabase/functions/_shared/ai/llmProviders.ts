// Provider-agnostic LLM client (Gemini default, OpenAI, Anthropic) using standard Web fetch.
// Works identically in Supabase Deno Edge Functions and Node 24 CLI scripts.

import type { AiProviderName } from './healthy365Domain.ts';

export interface LlmConfig {
  provider: AiProviderName;
  apiKey: string;
  model?: string;
  temperature?: number;
  jsonSchema?: Record<string, unknown>;
}

export interface LlmCompletionResult {
  provider: AiProviderName;
  model: string;
  rawText: string;
}

export const DEFAULT_MODELS: Record<AiProviderName, string> = {
  gemini: 'gemini-3.6-flash',
  openai: 'gpt-4.1-mini',
  anthropic: 'claude-sonnet-4-20250514',
};

export const GEMINI_FALLBACK_MODELS = ['gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'] as const;

/** Repairs common LLM JSON syntax slips (unescaped regex backslashes like \d/\s/\w/\., raw control chars in strings, trailing commas). */
function sanitizeLlmJson(input: string): string {
  let out = '';
  let inString = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (!inString) {
      if (ch === '"') {
        inString = true;
        out += ch;
      } else if (ch === ',') {
        let j = i + 1;
        while (j < input.length && /\s/.test(input[j])) j++;
        if (input[j] === '}' || input[j] === ']') {
          continue;
        }
        out += ch;
      } else {
        out += ch;
      }
      continue;
    }

    if (ch === '"') {
      inString = false;
      out += ch;
    } else if (ch === '\\') {
      const next = input[i + 1];
      if (next && '"\\/bfnrt'.includes(next)) {
        out += ch + next;
        i++;
      } else if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(input.slice(i + 2, i + 6))) {
        out += input.slice(i, i + 6);
        i += 5;
      } else {
        // Invalid JSON escape (e.g. \d, \s, \w, \., \() — preserve as literal backslash.
        out += '\\\\';
      }
    } else if (ch === '\n') {
      out += '\\n';
    } else if (ch === '\r') {
      out += '\\r';
    } else if (ch === '\t') {
      out += '\\t';
    } else if (ch.charCodeAt(0) < 0x20) {
      out += `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`;
    } else {
      out += ch;
    }
  }
  return out;
}

function tryParseJson<T>(text: string): { ok: true; value: T } | { ok: false; err: string } {
  try {
    return { ok: true, value: JSON.parse(text) as T };
  } catch (e1) {
    try {
      return { ok: true, value: JSON.parse(sanitizeLlmJson(text)) as T };
    } catch (e2) {
      const msg = e2 instanceof Error ? e2.message : String(e1);
      return { ok: false, err: msg };
    }
  }
}

/** Extracts a JSON object from raw LLM output (handles bare JSON, outer ```json fences, embedded code blocks, and common escape slips). */
export function extractJsonObject<T = unknown>(rawText: string): T {
  const trimmed = rawText.trim();
  // 1. Parse bare JSON first so markdown code fences INSIDE string values (e.g. ```sql ... ```) are never misread.
  const direct = tryParseJson<T>(trimmed);
  if (direct.ok) return direct.value;

  // 2. Strip outer markdown code fence only when the entire response is wrapped in one.
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*)\s*```$/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  if (fenceMatch) {
    const fenced = tryParseJson<T>(candidate);
    if (fenced.ok) return fenced.value;
  }

  // 3. Fallback: locate outermost { ... }
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  let lastErr = direct.err;
  if (start >= 0 && end > start) {
    const sliced = tryParseJson<T>(candidate.slice(start, end + 1));
    if (sliced.ok) return sliced.value;
    lastErr = sliced.err;
  }

  const posMatch = lastErr.match(/position\s+(\d+)/i);
  const pos = posMatch ? Number(posMatch[1]) : -1;
  const excerpt =
    pos >= 0
      ? candidate.slice(Math.max(0, pos - 40), pos + 40).replace(/\s+/g, ' ')
      : `${candidate.slice(0, 60)} … ${candidate.slice(-60)}`.replace(/\s+/g, ' ');
  throw new Error(`LLM response did not contain valid JSON (length=${trimmed.length}, ${lastErr}; near: "${excerpt}").`);
}

export async function callLlmJson(
  config: LlmConfig,
  systemPrompt: string,
  userPrompt: string,
  fetchImpl: typeof fetch = fetch,
): Promise<LlmCompletionResult> {
  const model = config.model || DEFAULT_MODELS[config.provider];
  const temperature = config.temperature ?? 0.5;

  if (!config.apiKey) {
    throw new Error(`Missing API key for provider "${config.provider}".`);
  }

  if (config.provider === 'gemini') {
    const requestedModel = model.replace(/^models\//, '');
    const modelsToTry =
      !config.model || requestedModel === DEFAULT_MODELS.gemini
        ? [requestedModel, ...GEMINI_FALLBACK_MODELS.filter((m) => m !== requestedModel)]
        : [requestedModel];

    let lastError = 'Gemini request failed.';
    for (const geminiModel of modelsToTry) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature,
            maxOutputTokens: 32768,
            responseMimeType: 'application/json',
            ...(config.jsonSchema ? { responseJsonSchema: config.jsonSchema } : {}),
            ...(/^gemini-3/i.test(geminiModel) ? { thinkingConfig: { thinkingLevel: 'low' } } : {}),
          },
        }),
      });
      if (!res.ok) {
        const errText = await res.text();
        lastError = `Gemini API error (${res.status}): ${errText.slice(0, 400)}`;
        // On transient capacity/rate-limit spikes, try the next fallback model immediately.
        if ((res.status === 503 || res.status === 429) && modelsToTry.length > 1) {
          continue;
        }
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
    }
    throw new Error(lastError);
  }

  if (config.provider === 'openai') {
    const res = await fetchImpl('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`OpenAI API error (${res.status}): ${errText.slice(0, 400)}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawText = data.choices?.[0]?.message?.content ?? '';
    if (!rawText) throw new Error('OpenAI returned an empty response.');
    return { provider: 'openai', model, rawText };
  }

  if (config.provider === 'anthropic') {
    const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 16000,
        temperature,
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }],
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Anthropic API error (${res.status}): ${errText.slice(0, 400)}`);
    }
    const data = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>;
    };
    const rawText = data.content?.filter((c) => c.type === 'text').map((c) => c.text ?? '').join('') ?? '';
    if (!rawText) throw new Error('Anthropic returned an empty response.');
    return { provider: 'anthropic', model, rawText };
  }

  throw new Error(`Unsupported AI provider: ${String(config.provider)}`);
}
