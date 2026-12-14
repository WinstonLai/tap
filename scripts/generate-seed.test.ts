import { describe, expect, it } from 'vitest';
import { buildSeedArtifacts, sqlStr } from './generate-seed.mjs';

function makeValidModule() {
  return {
    assessmentMeta: {
      slug: '2026-q3-test',
      cycle_name: '2026-Q3',
      domain_modules: ['steps_nsc'],
      sample_data_path: 'variations/2026-q3-test/sample_data.zip',
      sample_data_files: [],
      status: 'draft',
    },
    assessmentInfo: {
      title: 'Healthy 365 Test Assessment',
      intro_md: 'Welcome! Prices are $$50 and O\'Brien\'s steps.',
    },
    sections: { A: 'Section A' },
    questions: [
      {
        id: 'A1',
        section: 'A',
        title: "O'Brien's $$ Formula",
        prompt_md: 'Explain `$$` and single quotes.',
        answer_type: 'rich_text',
        max_score: 100,
        model_answer_md: 'Model answer with $$ and \'quotes\'.',
        rubric: [{ label: 'Mentions steps', points: 100, patterns: ['steps'], match: 'any', source: 'text' }],
      },
    ],
  };
}

describe('scripts/generate-seed.mjs', () => {
  it('safely handles $$ dollar signs and single quotes without breaking out of DO block', () => {
    const built = buildSeedArtifacts(makeValidModule());
    expect(built.qSql).toContain('do $seed_outer$');
    expect(built.qSql).toContain('end $seed_outer$;');
    expect(built.qSql).toContain("O''Brien''s $$ Formula");
    expect(built.kSql).toContain("''quotes''");
  });

  it('rejects outer dollar-quote tag collision and NUL bytes', () => {
    expect(() => sqlStr('hello $seed_outer$ world')).toThrow(/reserved outer dollar-quote tag/);
    expect(() => sqlStr('hello\0world')).toThrow(/NUL byte/);
  });

  it('rejects SQL injection in q.id, NaN max_score bypass, duplicate IDs, and ReDoS patterns', () => {
    const sqliId = makeValidModule();
    sqliId.questions[0].id = "A1','A',1); DROP TABLE public.admins; --";
    expect(() => buildSeedArtifacts(sqliId)).toThrow(/invalid id format/);

    const nanScore = makeValidModule();
    nanScore.questions[0].max_score = '100); DROP TABLE public.admins; --' as unknown as number;
    expect(() => buildSeedArtifacts(nanScore)).toThrow(/max_score must be a positive finite number/);

    const redos = makeValidModule();
    redos.questions[0].rubric[0].patterns = ['(a+)+$'];
    expect(() => buildSeedArtifacts(redos)).toThrow(/nested quantifier/);

    const dup = makeValidModule();
    dup.questions[0].max_score = 50;
    dup.questions[0].rubric[0].points = 50;
    dup.questions.push({ ...dup.questions[0] });
    expect(() => buildSeedArtifacts(dup)).toThrow(/Duplicate question id/);
  });

  it('normalizes rubric id, match, and source identically between SQL and answer_key.generated.json', () => {
    const mod = makeValidModule();
    mod.questions[0].rubric = [
      {
        id: 'custom-id-should-be-normalized',
        label: 'Mentions steps',
        points: '100',
        patterns: ['steps'],
        match: 'bogus_match',
        source: 'bogus_source',
      } as never,
    ];
    const built = buildSeedArtifacts(mod);
    const parsedJson = JSON.parse(built.answerKeyJson) as Array<{ rubric: Array<Record<string, unknown>> }>;
    const normalizedItem = parsedJson[0].rubric[0];
    expect(normalizedItem).toEqual({
      id: 'A1-1',
      label: 'Mentions steps',
      points: 100,
      patterns: ['steps'],
      match: 'any',
      source: 'any',
    });
    expect(built.kSql).toContain(JSON.stringify([normalizedItem]).replace(/'/g, "''"));
  });
});
