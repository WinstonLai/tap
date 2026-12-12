import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { synthesizeHealthy365Dataset } from './healthy365DataGen';
import { validateGeneratedAssessment, validateQuestion } from './validator';
import { buildMockVariationPayload } from './mockVariation';
import { buildZip } from './zipBuilder';
import { callLlmJson, DEFAULT_MODELS, extractJsonObject } from './llmProviders';
import { ASSESSMENT_JSON_SCHEMA, buildMarkBlueprint, buildVariationPrompt } from './promptBuilder';

describe('Healthy 365 AI & Synthetic Data Engine', () => {
  it('validates the mock Healthy 365 variation at 100 marks with all self-checks passing', () => {
    const payload = buildMockVariationPayload({
      cycleName: '2026-Q3',
      variationTheme: 'NSC & MVPA Pipeline',
      modules: ['heart_rate_mvpa', 'steps_nsc', 'badges_healthpoints'],
      difficulty: 'intern',
      seed: 42,
    });
    const report = validateGeneratedAssessment(payload);
    expect(report.totalMarks).toBe(100);
    expect(report.questionCount).toBe(13);
    expect(report.errors).toEqual([]);
    expect(report.valid).toBe(true);
    expect(report.selfChecks.every((sc) => sc.modelPct >= 85 && sc.offTopicPct <= 20)).toBe(true);
  });

  it('rejects rubric sum mismatches, ReDoS regexes, and weak model answers', () => {
    const payload = buildMockVariationPayload({
      cycleName: 'Test',
      variationTheme: 'Test',
      modules: ['steps_nsc'],
      difficulty: 'intern',
      seed: 1,
    });
    payload.questions[0].max_score = 99; // breaks total=100 and rubric sum
    payload.questions[1].rubric[0].patterns = ['(a+)+$']; // ReDoS nested quantifier
    payload.questions[2].model_answer_md = 'unrelated short text'; // fails >= 85% self-check

    const report = validateGeneratedAssessment(payload);
    expect(report.valid).toBe(false);
    expect(report.errors.some((e) => e.includes('expected exactly 100'))).toBe(true);
    expect(report.errors.some((e) => e.includes('nested quantifier'))).toBe(true);
    expect(report.errors.some((e) => e.includes('below 85% threshold'))).toBe(true);
  });

  it('does not falsely flag legitimate PDPA/streaming/medallion/MVPA rubric keywords in off-topic checks', () => {
    const res = validateQuestion(
      {
        id: 'D3',
        section: 'D',
        title: 'PDPA Hashing, Watermarks & Golden Layer',
        answer_type: 'rich_text',
        max_score: 6,
        prompt_md: 'Explain salted hashing, streaming watermarks, golden tables, and 10-minute MVPA windows.',
        model_answer_md: 'Use SHA-256 with a secret salt, event-time watermark handling, medallion golden layer tables, and >=10 continuous minutes.',
        rubric: [
          { label: 'Salted hashing', points: 2, patterns: ['\\bsalt\\b', 'sha-?256'], match: 'any', source: 'text' },
          { label: 'Watermarks & golden layer', points: 2, patterns: ['water', 'golden'], match: 'any', source: 'text' },
          { label: 'MVPA minutes', points: 2, patterns: ['minutes'], match: 'any', source: 'text' },
        ],
      },
      { D: 'Section D: Pipeline Architecture, Governance & PDPA' },
    );
    expect(res.selfCheck.offTopicPct).toBe(0);
    expect(res.selfCheck.modelPct).toBe(100);
    expect(res.errors).toEqual([]);
  });

  it('synthesizes deterministic, relational Healthy 365 CSVs across all 6 modules with exact anomaly manifest', () => {
    const spec = {
      user_count: 100,
      days: 14,
      start_date: '2026-10-01',
      modules: [
        'heart_rate_mvpa' as const,
        'steps_nsc' as const,
        'meal_logging_edsh' as const,
        'goals_challenges' as const,
        'badges_healthpoints' as const,
        'sleep_wellness' as const,
      ],
      anomalies: [],
    };
    const run1 = synthesizeHealthy365Dataset(spec, 777, 'Full Healthy 365');
    const run2 = synthesizeHealthy365Dataset(spec, 777, 'Full Healthy 365');
    const run3 = synthesizeHealthy365Dataset(spec, 888, 'Full Healthy 365');

    // Deterministic for same seed, distinct for different seed
    expect(run1.files.map((f) => f.filename)).toEqual([
      'users.csv',
      'heart_rate_telemetry.csv',
      'daily_steps.csv',
      'meal_logs.csv',
      'user_goals.csv',
      'badge_awards.csv',
      'healthpoints_ledger.csv',
      'sleep_logs.csv',
      'DATA_DICTIONARY.md',
    ]);
    expect(run1.files[0].content).toBe(run2.files[0].content);
    expect(run1.files[0].content).not.toBe(run3.files[0].content);

    // Admin anomaly manifest populated, while candidate DATA_DICTIONARY.md has zero anomaly spoilers
    expect(run1.anomalyManifest.length).toBeGreaterThanOrEqual(8);
    const dict = run1.files.find((f) => f.filename === 'DATA_DICTIONARY.md')!.content;
    expect(dict).toContain('220 - age');
    expect(dict).not.toContain('injectedCount');
    expect(dict).not.toContain('impossible_bpm');
  });

  it('packages synthesized files into a standard ZIP archive readable by JSZip', async () => {
    const largeCsv = `user_id,age,planning_area\n${'H365-0001,28,Tampines\nH365-0002,34,Jurong West\n'.repeat(5000)}`;
    const zipBytes = await buildZip([
      { filename: 'users.csv', content: largeCsv },
      { filename: 'DATA_DICTIONARY.md', content: '# Healthy 365 Data Dictionary\n' },
    ]);
    expect(zipBytes.length).toBeLessThan(largeCsv.length / 10);
    const loaded = await JSZip.loadAsync(zipBytes);
    expect(Object.keys(loaded.files).sort()).toEqual(['DATA_DICTIONARY.md', 'users.csv']);
    const usersCsv = await loaded.file('users.csv')!.async('string');
    expect(usersCsv).toBe(largeCsv);
  });

  it('formats requests and extracts JSON across Gemini, OpenAI, and Anthropic providers', async () => {
    expect(extractJsonObject<{ ok: boolean }>('```json\n{"ok":true}\n```')).toEqual({ ok: true });
    // Embedded markdown code fences inside valid JSON string values (e.g. SQL answers) must not break extraction
    const jsonWithEmbeddedCodeFence = JSON.stringify({
      questions: [{ id: 'C1', model_answer_md: 'Use SQL:\n```sql\nSELECT user_id FROM daily_steps;\n```' }],
    });
    expect(extractJsonObject<{ questions: Array<{ id: string }> }>(jsonWithEmbeddedCodeFence).questions[0].id).toBe('C1');
    expect(
      extractJsonObject<{ questions: Array<{ id: string }> }>(`\`\`\`json\n${jsonWithEmbeddedCodeFence}\n\`\`\``)
        .questions[0].id,
    ).toBe('C1');
    // Unescaped regex backslashes (\d, \s, \.), raw newlines in strings, and trailing commas should auto-repair
    const sloppyJson =
      String.raw`{"patterns": ["\\d+", "\d+", "\s+mvpa\.min", "\w+",], "note": "line1` + '\n' + String.raw`line2",}`;
    const repaired = extractJsonObject<{ patterns: string[]; note: string }>(sloppyJson);
    expect(repaired.patterns).toEqual(['\\d+', '\\d+', '\\s+mvpa\\.min', '\\w+']);
    expect(repaired.note).toBe('line1\nline2');

    const seenUrls: string[] = [];
    const seenBodies: string[] = [];
    const mockFetch = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const s = String(url);
      seenUrls.push(s);
      seenBodies.push(String(init?.body ?? ''));
      if (s.includes('generativelanguage.googleapis.com')) {
        // Simulate 503 overload on the primary Gemini model to verify automatic fallback
        if (s.includes('gemini-3.6-flash') && seenUrls.length === 1) {
          return new Response('{"error":{"code":503,"status":"UNAVAILABLE"}}', { status: 503 });
        }
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    { thought: true, text: 'internal reasoning' },
                    { text: '{"p":"gemini"}' },
                  ],
                },
              },
            ],
          }),
        );
      }
      if (s.includes('api.openai.com')) {
        return new Response(JSON.stringify({ choices: [{ message: { content: '{"p":"openai"}' } }] }));
      }
      return new Response(JSON.stringify({ content: [{ type: 'text', text: '{"p":"anthropic"}' }] }));
    };

    const g = await callLlmJson(
      { provider: 'gemini', apiKey: 'k', jsonSchema: ASSESSMENT_JSON_SCHEMA },
      'sys',
      'usr',
      mockFetch as typeof fetch,
    );
    const gPrefixed = await callLlmJson(
      { provider: 'gemini', apiKey: 'k', model: 'models/gemini-3.6-flash' },
      'sys',
      'usr',
      mockFetch as typeof fetch,
    );
    const o = await callLlmJson({ provider: 'openai', apiKey: 'k' }, 'sys', 'usr', mockFetch as typeof fetch);
    const a = await callLlmJson({ provider: 'anthropic', apiKey: 'k' }, 'sys', 'usr', mockFetch as typeof fetch);
    expect(DEFAULT_MODELS.gemini).toBe('gemini-3.6-flash');
    expect(g.model).toBe('gemini-3.8-flash'); // fell back after 503 on gemini-3.6-flash
    expect(gPrefixed.model).toBe('gemini-3.6-flash');
    expect(seenUrls[2]).toContain('/models/gemini-3.6-flash:generateContent');
    expect(JSON.parse(seenBodies[1]).generationConfig.responseJsonSchema).toEqual(ASSESSMENT_JSON_SCHEMA);
    expect(extractJsonObject(g.rawText)).toEqual({ p: 'gemini' });
    expect(extractJsonObject(o.rawText)).toEqual({ p: 'openai' });
    expect(extractJsonObject(a.rawText)).toEqual({ p: 'anthropic' });
  });

  it('builds exact 100-mark per-question blueprints for every supported question count (5–20)', () => {
    for (let n = 5; n <= 20; n++) {
      const slots = buildMarkBlueprint(n);
      expect(slots).toHaveLength(n);
      expect(slots.reduce((sum, s) => sum + s.marks, 0)).toBe(100);
      expect(slots.every((s) => Number.isInteger(s.marks) && s.marks > 0)).toBe(true);
    }
    const prompt = buildVariationPrompt({
      cycleName: '2026-Q3',
      variationTheme: 'Test',
      modules: ['steps_nsc'],
      difficulty: 'intern',
      questionCount: 13,
      seed: 42,
    });
    expect(prompt).toContain('A1=7m, A2=8m, A3=7m (subtotal: 22 marks)');
    expect(prompt).toContain('C1=9m, C2=9m, C3=8m, C4=8m (subtotal: 34 marks)');
  });
});
