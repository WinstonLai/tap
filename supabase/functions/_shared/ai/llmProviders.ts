// Provider-agnostic LLM client (Gemini default, OpenAI, Anthropic) using standard Web fetch.
// Works identically in Supabase Deno Edge Functions and Node 24 CLI scripts.

import type { AiProviderName } from './healthy365Domain.ts';

export interface LlmConfig {
  provider: AiProviderName;
  apiKey: string;
  model?: string;
  temperature?: number;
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

/** Extracts a JSON object from raw LLM output (handles bare JSON, outer ```json fences, or embedded code blocks). */
export function extractJsonObject<T = unknown>(rawText: string): T {
  const trimmed = rawText.trim();
  // 1. Parse bare JSON first so markdown code fences INSIDE string values (e.g. ```sql ... ```) are never misread.
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    // Continue to fence stripping / fallback extraction
  }

  // 2. Strip outer markdown code fence only when the entire response is wrapped in one.
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*)\s*```$/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  try {
    return JSON.parse(candidate) as T;
  } catch {
    // 3. Fallback: locate outermost { ... }
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1)) as T;
      } catch {
        // Fall through to descriptive error
      }
    }
    throw new Error(`LLM response did not contain valid JSON (length=${trimmed.length}).`);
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
