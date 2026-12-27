import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { synthesizeHealthy365Dataset } from './healthy365DataGenerator';
import {
  checkRegexSafety,
  compileSafeRegex,
  normalizeGeneratedPayload,
  normalizeRubricItems,
  validateGeneratedAssessment,
  validateQuestion,
} from './assessmentValidator';
import { isHealthy365ModuleId } from './healthy365Domain';
import { buildMockVariationPayload } from './mockVariation';
import { buildZip } from '../zipArchive';
import {
  callLlmJson,
  DEFAULT_MODELS,
  extractJsonObject,
  GEMINI_FALLBACK_PER_ATTEMPT_MS,
  LlmTimeoutError,
  redactSecrets,
  resolveProviderModel,
} from './llmClient';
import { ASSESSMENT_JSON_SCHEMA, buildMarkBlueprint, buildVariationPrompt } from './assessmentPrompts';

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
    const seenHeaders: Array<Record<string, string>> = [];
    const seenBodies: string[] = [];
    const mockFetch = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const s = String(url);
      seenUrls.push(s);
      seenHeaders.push((init?.headers as Record<string, string>) ?? {});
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
    // Gemini API key must be sent via x-goog-api-key header, never in URL query string
    expect(seenUrls[0]).not.toContain('key=');
    expect(seenHeaders[0]['x-goog-api-key']).toBe('k');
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

  it('rejects advanced ReDoS patterns, allows valid SGT timezone regexes, and never executes flagged regexes', () => {
    expect(checkRegexSafety('(a+)+$')).not.toBeNull();
    expect(checkRegexSafety('((a+))+$')).not.toBeNull();
    expect(checkRegexSafety('(a|a)+$')).not.toBeNull();
    expect(checkRegexSafety('(a+){2,}')).not.toBeNull();
    expect(checkRegexSafety('(a{1,100}){1,100}')).not.toBeNull();
    expect(checkRegexSafety('([^)]+)+$')).not.toBeNull();
    expect(checkRegexSafety('.*.*.*.*=')).not.toBeNull();
    // Legitimate Healthy 365 patterns must pass
    expect(checkRegexSafety('(\\+08:00)?')).toBeNull();
    expect(checkRegexSafety('(220\\s*-\\s*age|max_hr)')).toBeNull();
    expect(checkRegexSafety('(foo+)?')).toBeNull();

    // validateQuestion must not hang on catastrophic regexes
    const res = validateQuestion(
      {
        id: 'A1',
        section: 'A',
        title: 'Test',
        answer_type: 'rich_text',
        max_score: 10,
        prompt_md: 'Prompt',
        model_answer_md: `${'a'.repeat(40)}!`,
        rubric: [{ label: 'Bad', points: 10, patterns: ['(a+)+$'], match: 'any', source: 'text' }],
      },
      { A: 'Section A' },
    );
    expect(res.errors.some((e) => e.includes('nested quantifier'))).toBe(true);
  });

  it('routes badges_healthpoints anomalies to healthpoints_ledger and generates valid redemptions', () => {
    const mock = buildMockVariationPayload({
      cycleName: '2026-Q3',
      variationTheme: 'Badges & Points',
      modules: ['badges_healthpoints'],
      difficulty: 'intern',
      seed: 42,
    });
    expect(mock.dataset_spec.anomalies.some((a) => a.table === 'healthpoints_ledger' && a.code === 'duplicate_points_credit')).toBe(true);
    expect(mock.dataset_spec.anomalies.some((a) => a.table === 'healthpoints_ledger' && a.code === 'negative_balance_redeem')).toBe(true);

    const synthesized = synthesizeHealthy365Dataset(mock.dataset_spec, 42, 'Badges Test');
    const dupManifest = synthesized.anomalyManifest.find((m) => m.table === 'healthpoints_ledger' && m.code === 'duplicate_points_credit');
    expect((dupManifest?.injectedCount ?? 0)).toBeGreaterThan(0);

    // Verify valid redemptions (negative points_delta NOT in negative_balance_redeem manifest) exist
    const hpCsv = synthesized.files.find((f) => f.filename === 'healthpoints_ledger.csv')!.content;
    const negManifest = synthesized.anomalyManifest.find((m) => m.table === 'healthpoints_ledger' && m.code === 'negative_balance_redeem');
    const badIds = new Set(negManifest?.sampleIds ?? []);
    const validRedeems = hpCsv
      .split('\n')
      .slice(1)
      .filter((line) => {
        const cols = line.split(',');
        return cols[3] === 'redeem' && Number(cols[5]) < 0 && !badIds.has(cols[0]);
      });
    expect(validRedeems.length).toBeGreaterThan(0);
  });

  it('rejects prototype-chain keys in module lists', () => {
    expect(isHealthy365ModuleId('constructor')).toBe(false);
    expect(isHealthy365ModuleId('toString')).toBe(false);
    expect(isHealthy365ModuleId('steps_nsc')).toBe(true);

    const mock = buildMockVariationPayload({
      cycleName: '2026-Q3',
      variationTheme: 'Proto Test',
      modules: ['steps_nsc'],
      difficulty: 'intern',
      seed: 1,
    });
    const normalized = normalizeGeneratedPayload(
      { ...mock, dataset_spec: { ...mock.dataset_spec, modules: ['constructor' as never, 'steps_nsc'] } },
      ['steps_nsc'],
    );
    expect(normalized.dataset_spec.modules).toEqual(['steps_nsc']);
  });

  it('rejects non-object JSON in extractJsonObject, invalid calendar dates, negative rubric points, and unsafe ZIP paths', async () => {
    expect(() => extractJsonObject('null')).toThrow();
    expect(() => extractJsonObject('[1,2,3]')).toThrow();
    expect(() => extractJsonObject('"hello"')).toThrow();

    // OpenAI / Anthropic truncation checks
    await expect(
      callLlmJson(
        { provider: 'openai', apiKey: 'k' },
        's',
        'u',
        async () => new Response(JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: '{"a":1' } }] })),
      ),
    ).rejects.toThrow(/max token limit/i);
    await expect(
      callLlmJson(
        { provider: 'anthropic', apiKey: 'k' },
        's',
        'u',
        async () => new Response(JSON.stringify({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"a":1' }] })),
      ),
    ).rejects.toThrow(/max_tokens/i);

    // Validator rejects empty title and negative rubric points
    const badQ = validateQuestion(
      {
        id: 'A1',
        section: 'A',
        title: '',
        answer_type: 'rich_text',
        max_score: 10,
        prompt_md: 'Prompt',
        model_answer_md: 'steps',
        rubric: [
          { label: 'Pos', points: 12, patterns: ['steps'], match: 'any', source: 'text' },
          { label: 'Neg', points: -2, patterns: ['never'], match: 'any', source: 'text' },
        ],
      },
      { A: 'Section A' },
    );
    expect(badQ.errors.some((e) => e.includes('missing title'))).toBe(true);
    expect(badQ.errors.some((e) => e.includes('positive number'))).toBe(true);

    // Lowercase sections & invalid calendar dates normalize safely
    const mock = buildMockVariationPayload({
      cycleName: '2026-Q3',
      variationTheme: 'Normalize',
      modules: ['steps_nsc'],
      difficulty: 'intern',
      seed: 0,
    });
    const norm = normalizeGeneratedPayload(
      {
        ...mock,
        sections: { a: 'Sec A', b: 'Sec B', c: 'Sec C', d: 'Sec D' },
        dataset_spec: { ...mock.dataset_spec, start_date: '2026-13-45', user_count: 999 },
      },
      ['steps_nsc'],
    );
    expect(norm.sections.A).toBe('Sec A');
    expect(norm.dataset_spec.start_date).toBe('2026-10-01');
    expect(norm.dataset_spec.user_count).toBe(500);

    // seed=0 is distinct from seed=2026
    const run0 = synthesizeHealthy365Dataset(norm.dataset_spec, 0, 'Seed 0');
    const run2026 = synthesizeHealthy365Dataset(norm.dataset_spec, 2026, 'Seed 2026');
    expect(run0.files[0].content).not.toBe(run2026.files[0].content);

    // ZIP path hygiene
    await expect(buildZip([{ filename: '../evil.csv', content: 'x' }])).rejects.toThrow(RangeError);
    await expect(buildZip([{ filename: '/abs.csv', content: 'x' }])).rejects.toThrow(RangeError);
    await expect(
      buildZip([
        { filename: 'dup.csv', content: 'a' },
        { filename: 'dup.csv', content: 'b' },
      ]),
    ).rejects.toThrow(RangeError);
  });

  it('keeps anomalyManifest counts aligned with actual synthesized CSV rows across HR, steps, meals, and goals', () => {
    const spec = {
      user_count: 150,
      days: 20,
      start_date: '2026-10-01',
      modules: ['heart_rate_mvpa', 'steps_nsc', 'meal_logging_edsh', 'goals_challenges'] as const,
      anomalies: [],
    };
    const syn = synthesizeHealthy365Dataset({ ...spec, modules: [...spec.modules] }, 42, 'Accuracy Check');

    const hrCsv = syn.files.find((f) => f.filename === 'heart_rate_telemetry.csv')!.content.trim().split('\n').slice(1);
    const actualUtcDrift = hrCsv.filter((r) => r.split(',')[2].endsWith('Z')).length;
    const manifestUtcDrift = syn.anomalyManifest.find((m) => m.code === 'utc_sgt_drift')?.injectedCount ?? 0;
    expect(manifestUtcDrift).toBe(actualUtcDrift);

    const actualImpossibleBpm = hrCsv.filter((r) => {
      const bpm = Number(r.split(',')[3]);
      return bpm <= 25 || bpm > 235;
    }).length;
    const manifestImpossibleBpm = syn.anomalyManifest.find((m) => m.code === 'impossible_bpm')?.injectedCount ?? 0;
    expect(manifestImpossibleBpm).toBe(actualImpossibleBpm);

    const stepsCsv = syn.files.find((f) => f.filename === 'daily_steps.csv')!.content.trim().split('\n').slice(1);
    const actualExtremeSteps = stepsCsv.filter((r) => {
      const s = Number(r.split(',')[3]);
      return s < 0 || s > 120000;
    }).length;
    const manifestExtremeSteps = syn.anomalyManifest.find((m) => m.code === 'extreme_or_negative_steps')?.injectedCount ?? 0;
    expect(manifestExtremeSteps).toBe(actualExtremeSteps);

    const goalsCsv = syn.files.find((f) => f.filename === 'user_goals.csv')!.content.trim().split('\n').slice(1);
    const actualInverted = goalsCsv.filter((r) => {
      const cols = r.split(',');
      return cols[6] < cols[5];
    }).length;
    const manifestInverted = syn.anomalyManifest.find((m) => m.code === 'inverted_goal_dates')?.injectedCount ?? 0;
    expect(manifestInverted).toBe(actualInverted);

    // Count extra active rows per (user_id, goal_type) — must match overlapping_active_goals manifest
    const activeByKey = new Map<string, number>();
    for (const r of goalsCsv) {
      const cols = r.split(',');
      if (cols[7] === 'active') {
        const k = `${cols[1]}:${cols[2]}`;
        activeByKey.set(k, (activeByKey.get(k) ?? 0) + 1);
      }
    }
    const actualOverlaps = [...activeByKey.values()].reduce((s, n) => s + Math.max(0, n - 1), 0);
    const manifestOverlaps = syn.anomalyManifest.find((m) => m.code === 'overlapping_active_goals')?.injectedCount ?? 0;
    expect(manifestOverlaps).toBe(actualOverlaps);
  });

  it('uses current Anthropic default model and enforces shared deadlineMs budget across Gemini fallbacks', async () => {
    expect(DEFAULT_MODELS.anthropic).toBe('claude-sonnet-5-5');

    // Low remaining budget (< 15s) rejects immediately with LlmTimeoutError without calling fetch
    let called = 0;
    const neverFetch = (async () => {
      called += 1;
      return new Response('{}');
    }) as typeof fetch;

    await expect(
      callLlmJson(
        { provider: 'gemini', apiKey: 'k', deadlineMs: Date.now() + 5_000 },
        'sys',
        'usr',
        neverFetch,
      ),
    ).rejects.toBeInstanceOf(LlmTimeoutError);
    expect(called).toBe(0);

    // disableFallbacks prevents trying secondary Gemini models on 503
    const modelsHit: string[] = [];
    const always503 = (async (url: string | URL | Request) => {
      modelsHit.push(String(url));
      return new Response('overloaded', { status: 503 });
    }) as typeof fetch;

    await expect(
      callLlmJson(
        { provider: 'gemini', apiKey: 'k', disableFallbacks: true, deadlineMs: Date.now() + 60_000 },
        'sys',
        'usr',
        always503,
      ),
    ).rejects.toThrow(/503/);
    expect(modelsHit).toHaveLength(1);
  });

  it('instructs candidates to test code in Databricks Free Edition (no portal runtime) in prompts and mocks', () => {
    const prompt = buildVariationPrompt({
      cycleName: '2026-Q3',
      variationTheme: 'Wellness Goals & Badges',
      modules: ['steps_nsc', 'badges_healthpoints'],
      difficulty: 'intern',
      seed: 99,
    });
    expect(prompt).toContain('Databricks Free Edition');
    expect(prompt).toContain('does not support runtime execution');

    const mock = buildMockVariationPayload({
      cycleName: '2026-Q3',
      variationTheme: 'Wellness Goals & Badges',
      modules: ['steps_nsc', 'badges_healthpoints'],
      difficulty: 'intern',
      seed: 99,
    });
    expect(mock.assessment_info.intro_md).toContain('Databricks Free Edition');
    expect(mock.assessment_info.intro_md).toContain('does not support runtime execution');

    const normalized = normalizeGeneratedPayload(
      {
        ...mock,
        assessment_info: {
          ...mock.assessment_info,
          intro_md:
            '*Note: Candidates are encouraged to use Databricks Community Edition to test and verify their SQL and PySpark code.*',
        },
      },
      ['steps_nsc'],
    );
    expect(normalized.assessment_info.intro_md).toContain('Databricks Free Edition');
    expect(normalized.assessment_info.intro_md).not.toContain('Databricks Community Edition');
  });

  it('honors full deadlineMs for single-model overrides and caps Gemini 2.5 thinkingBudget', async () => {
    vi.useFakeTimers();
    try {
      const seenBodies: string[] = [];
      // Simulate a custom Gemini 2.5 Pro override taking 90s inside a 120s deadline (previously aborted at 75s)
      const slowFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
        seenBodies.push(String(init?.body ?? ''));
        return await new Promise<Response>((resolve, reject) => {
          const t = setTimeout(() => {
            resolve(
              new Response(
                JSON.stringify({
                  candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
                }),
              ),
            );
          }, 90_000);
          init?.signal?.addEventListener(
            'abort',
            () => {
              clearTimeout(t);
              reject(init.signal?.reason ?? new Error('aborted'));
            },
            { once: true },
          );
        });
      }) as typeof fetch;

      const promise = callLlmJson(
        {
          provider: 'gemini',
          apiKey: 'k',
          model: 'gemini-2.5-pro',
          deadlineMs: Date.now() + 120_000,
        },
        'sys',
        'usr',
        slowFetch,
      );
      await vi.advanceTimersByTimeAsync(90_000);
      const res = await promise;
      expect(res.model).toBe('gemini-2.5-pro');
      expect(extractJsonObject(res.rawText)).toEqual({ ok: true });
      expect(JSON.parse(seenBodies[0]).generationConfig.thinkingConfig).toEqual({ thinkingBudget: 1024 });

      // Default Gemini cascade gives primary GEMINI_FALLBACK_PER_ATTEMPT_MS (85s) before falling back
      expect(GEMINI_FALLBACK_PER_ATTEMPT_MS).toBe(85_000);
      const cascadeUrls: string[] = [];
      const cascadeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const s = String(url);
        cascadeUrls.push(s);
        if (s.includes('gemini-3.6-flash')) {
          return await new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener(
              'abort',
              () => reject(init.signal?.reason ?? new Error('aborted')),
              { once: true },
            );
          });
        }
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"fallback":true}' }] } }],
          }),
        );
      }) as typeof fetch;

      const cascadePromise = callLlmJson(
        { provider: 'gemini', apiKey: 'k', deadlineMs: Date.now() + 120_000 },
        'sys',
        'usr',
        cascadeFetch,
      );
      await vi.advanceTimersByTimeAsync(85_000);
      const cascadeRes = await cascadePromise;
      expect(cascadeUrls).toHaveLength(2);
      expect(cascadeRes.model).toBe('gemini-3.8-flash');
    } finally {
      vi.useRealTimers();
    }
  });

  it('blocks ReDoS bypasses (nested alternation, overlapping broad quantifiers, named backrefs, control chars) and prototype sections', () => {
    expect(checkRegexSafety('((a|a))+$')).not.toBeNull();
    expect(checkRegexSafety('(?:(?:a|aa))+$')).not.toBeNull();
    expect(checkRegexSafety('[\\s\\S]+[\\s\\S]+[\\s\\S]+!$')).not.toBeNull();
    expect(checkRegexSafety('\\w+\\w+\\w+\\w+!$')).not.toBeNull();
    expect(checkRegexSafety('(?<x>a+)\\k<x>\\k<x>!$')).not.toBeNull();
    expect(checkRegexSafety('\x08user_id\x08')).not.toBeNull();
    // Legitimate Healthy 365 rubric regexes still pass
    expect(checkRegexSafety('220\\s*-\\s*.*age')).toBeNull();
    expect(checkRegexSafety('age\\s+is\\s+null|age\\s*<|age\\s*>|between')).toBeNull();
    expect(checkRegexSafety('(\\+08:00)?')).toBeNull();

    const protoCheck = validateQuestion(
      {
        id: 'A1',
        section: 'constructor',
        title: 'Test',
        answer_type: 'rich_text',
        max_score: 10,
        prompt_md: 'Prompt',
        model_answer_md: 'Healthy 365 MVPA answer',
        rubric: [{ id: 'A1-1', label: 'MVPA', points: 10, patterns: ['mvpa'], match: 'any', source: 'text' }],
      },
      { A: 'Section A' },
    );
    expect(protoCheck.errors.some((e) => e.includes('unknown section'))).toBe(true);
  });

  it('survives malformed LLM shapes in normalizeGeneratedPayload and preserves domain anomalies when spec has only unrecognized/users anomalies', () => {
    const normalized = normalizeGeneratedPayload(
      {
        assessment_info: { title: 'Test', intro_md: 'Intro' },
        sections: { A: 'Sec A' },
        questions: [null, { id: 'a1', section: 'a', rubric: [null, { id: 123, label: 'L', points: 10, patterns: ['x'] }] }] as never,
        dataset_spec: {
          user_count: 150.7,
          days: 14.3,
          start_date: '2026-10-01',
          modules: 'steps_nsc' as never,
          anomalies: [null, { table: 'users', code: 'invalid_or_missing_age', rate: 0.05 }] as never,
        },
      },
      ['steps_nsc'],
    );
    expect(normalized.questions).toHaveLength(1);
    expect(normalized.questions[0].rubric[0].id).toBe('A1-1');
    expect(normalized.dataset_spec.user_count).toBe(151);
    expect(normalized.dataset_spec.days).toBe(14);
    expect(normalized.dataset_spec.modules).toEqual(['steps_nsc']);

    // Users-only or hallucinated anomalies must NOT silently zero out domain-table anomalies
    const syn = synthesizeHealthy365Dataset(normalized.dataset_spec, 42, 'Test');
    expect(syn.anomalyManifest.some((a) => a.table === 'daily_steps')).toBe(true);
  });

  it('extracts JSON cleanly around preamble/postamble braces and falls back on Gemini response-body read timeout', async () => {
    const raw = 'Note: join on {user_id}.\n{"assessment_info":{"title":"OK"},"questions":[]}\nDone {ok}.';
    expect(extractJsonObject(raw)).toEqual({ assessment_info: { title: 'OK' }, questions: [] });

    // Gemini primary returns HTTP 200 but stalls while reading body -> falls back to gemini-3.8-flash
    const urls: string[] = [];
    const flakyStreamFetch = (async (url: string | URL | Request) => {
      const s = String(url);
      urls.push(s);
      if (s.includes('gemini-3.6-flash')) {
        return {
          ok: true,
          status: 200,
          json: async () => {
            throw new TypeError('network stream aborted');
          },
          text: async () => '',
        } as unknown as Response;
      }
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"recovered":true}' }] } }] }),
      );
    }) as typeof fetch;

    const res = await callLlmJson(
      { provider: 'gemini', apiKey: 'k', deadlineMs: Date.now() + 90_000 },
      'sys',
      'usr',
      flakyStreamFetch,
    );
    expect(urls).toHaveLength(2);
    expect(res.model).toBe('gemini-3.8-flash');
    expect(extractJsonObject(res.rawText)).toEqual({ recovered: true });
  });

  it('rejects Windows drive-letter Zip Slip paths, control chars, and case-insensitive duplicates in buildZip', async () => {
    await expect(buildZip([{ filename: 'C:/Windows/evil.txt', content: 'x' }])).rejects.toThrow(/Unsafe ZIP entry/);
    await expect(buildZip([{ filename: 'bad\nname.csv', content: 'x' }])).rejects.toThrow(/Unsafe ZIP entry/);
    await expect(
      buildZip([
        { filename: 'users.csv', content: 'a' },
        { filename: 'USERS.CSV', content: 'b' },
      ]),
    ).rejects.toThrow(/Duplicate ZIP entry/);
  });

  it('preserves bit-for-bit Mulberry32 CSV & ZIP determinism and caches safe stateless regexes', async () => {
    const ds = synthesizeHealthy365Dataset(
      {
        user_count: 500,
        days: 45,
        start_date: '2026-10-01',
        modules: [
          'heart_rate_mvpa',
          'steps_nsc',
          'meal_logging_edsh',
          'goals_challenges',
          'badges_healthpoints',
          'sleep_wellness',
        ],
        anomalies: [],
      },
      42,
      'Determinism Snapshot 42',
    );
    const zip = await buildZip(ds.files);
    const zipHash = createHash('sha256').update(zip).digest('hex');
    const anomalyHash = createHash('sha256').update(JSON.stringify(ds.anomalyManifest)).digest('hex');
    expect(zip.length).toBe(270788);
    expect(zipHash).toBe('0a8a3e3f637a9a5fff77e8d075084220a678d1f9bc9ed9eed35901519c8f8243');
    expect(anomalyHash).toBe('a815d5439e840bc1bbbd28a12528dbd2bc3b58e230447fe1c91abf5a02909c34');

    const r1 = compileSafeRegex('\\bmvpa\\b');
    const r2 = compileSafeRegex('\\bmvpa\\b');
    expect(r1).not.toBeNull();
    expect(r1).toBe(r2);
    expect(r1!.test('Weekly MVPA target')).toBe(true);
    expect(compileSafeRegex('((a|a))+$')).toBeNull();

    const items = normalizeRubricItems([null, 'bad', { label: '  Key  ', points: 5, patterns: ['pk'] }], 'B1');
    expect(items).toEqual([
      { id: 'B1-1', label: 'Key', points: 5, patterns: ['pk'], match: 'any', source: 'any' },
    ]);

    expect(redactSecrets('failed: https://x?key=abc&tok=my%2Bsecret%2Fkey', ['my+secret/key'])).toBe(
      'failed: https://x?key=[REDACTED]&tok=[REDACTED]',
    );
    expect(
      resolveProviderModel('openai', 'gemini', (k) => (k === 'AI_MODEL' ? 'gemini-3.6-flash' : undefined)),
    ).toBe(DEFAULT_MODELS.openai);
  });
});
