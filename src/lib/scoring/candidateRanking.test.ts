import { describe, expect, it } from 'vitest';
import { csvCell } from './csv';
import { buildSummaryCsv, rankSummary } from './candidateRanking';
import type { Assessment, Candidate, Mark, Question } from '../types';

const assessment: Assessment = {
  id: 'a1',
  slug: '2026-q3-nsc',
  cycle_name: '2026-Q3',
  title: 'Healthy 365 NSC Variation',
  intro_md: '',
  domain_modules: ['steps_nsc'],
  sample_data_path: null,
  sample_data_files: [],
  status: 'published',
  total_marks: 100,
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
};

const questions: Question[] = [
  { assessment_id: 'a1', id: 'A1', section: 'A', section_title: 'Sec A', sort_order: 1, title: 'Q1', prompt_md: '', answer_type: 'rich_text', max_score: 50 },
  { assessment_id: 'a1', id: 'B1', section: 'B', section_title: 'Sec B', sort_order: 2, title: 'Q2', prompt_md: '', answer_type: 'code', max_score: 50 },
];

const mkCand = (id: string, name: string, status: Candidate['status'], active: number): Candidate => ({
  id,
  assessment_id: 'a1',
  email: `${id}@example.com`,
  full_name: name,
  access_expires_at: '2026-12-30T00:00:00Z',
  is_active: true,
  status,
  started_at: '2026-10-05T01:00:00Z',
  submitted_at: status === 'submitted' ? '2026-10-05T03:00:00Z' : null,
  active_seconds: active,
  last_heartbeat_at: null,
  password_issued_at: null,
  created_at: '2026-10-01T00:00:00Z',
});

describe('summary & csv', () => {
  it('neutralizes spreadsheet formula prefixes in csvCell', () => {
    expect(csvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(csvCell('+cmd')).toBe("'+cmd");
    expect(csvCell('-1+1')).toBe("'-1+1");
    expect(csvCell('@evil')).toBe("'@evil");
    expect(csvCell('Plain, "Text"')).toBe('"Plain, ""Text"""');
  });

  it('ranks only submitted marked candidates with competition ties and emits BOM CSV', () => {
    const candidates = [
      mkCand('c1', '=Alice', 'submitted', 1800),
      mkCand('c2', 'Bob', 'submitted', 2000),
      mkCand('c3', 'Charlie', 'in_progress', 900),
      mkCand('c4', 'Dana', 'submitted', 1500),
    ];
    const marks: Record<string, Record<string, Mark>> = {
      c1: {
        A1: { candidate_id: 'c1', assessment_id: 'a1', question_id: 'A1', auto_score: 40, rubric_hits: null, final_score: null, reviewer_comment: null, reviewed_by: null, reviewed_at: null },
        B1: { candidate_id: 'c1', assessment_id: 'a1', question_id: 'B1', auto_score: 45, rubric_hits: null, final_score: null, reviewer_comment: null, reviewed_by: null, reviewed_at: null },
      },
      c2: {
        A1: { candidate_id: 'c2', assessment_id: 'a1', question_id: 'A1', auto_score: 40, rubric_hits: null, final_score: null, reviewer_comment: null, reviewed_by: null, reviewed_at: null },
        B1: { candidate_id: 'c2', assessment_id: 'a1', question_id: 'B1', auto_score: 45, rubric_hits: null, final_score: null, reviewer_comment: null, reviewed_by: null, reviewed_at: null },
      },
      c3: {
        A1: { candidate_id: 'c3', assessment_id: 'a1', question_id: 'A1', auto_score: 50, rubric_hits: null, final_score: null, reviewer_comment: null, reviewed_by: null, reviewed_at: null },
      },
    };

    const { rows, isCrossVariation } = rankSummary(candidates, { a1: questions }, marks, { a1: assessment });
    expect(isCrossVariation).toBe(false);
    expect(rows[0].rank).toBe(1);
    expect(rows[1].rank).toBe(1); // tied at 85
    expect(rows[2].rank).toBeNull(); // in_progress never competes
    expect(rows[3].rank).toBeNull(); // submitted but not marked

    const csv = buildSummaryCsv(candidates, { a1: questions }, marks, { a1: assessment });
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain("'=Alice");
    expect(csv).toContain('not marked');
  });

  it('tie-breaks on server elapsed time (not suppressible active_seconds) and suppresses rank across multiple variations', () => {
    const fastElapsedSlowActive: Candidate = {
      ...mkCand('c-fast', 'Fast Elapsed', 'submitted', 3600),
      started_at: '2026-10-05T01:00:00Z',
      submitted_at: '2026-10-05T01:30:00Z', // 30m elapsed
    };
    const slowElapsedZeroActive: Candidate = {
      ...mkCand('c-slow', 'Zero Heartbeat', 'submitted', 0),
      started_at: '2026-10-05T01:00:00Z',
      submitted_at: '2026-10-05T03:00:00Z', // 2h elapsed
    };
    const tieMarks: Record<string, Record<string, Mark>> = {
      'c-fast': {
        A1: { candidate_id: 'c-fast', assessment_id: 'a1', question_id: 'A1', auto_score: 50, rubric_hits: null, final_score: null, reviewer_comment: null, reviewed_by: null, reviewed_at: null },
        B1: { candidate_id: 'c-fast', assessment_id: 'a1', question_id: 'B1', auto_score: 0, rubric_hits: null, final_score: null, reviewer_comment: null, reviewed_by: null, reviewed_at: null },
      },
      'c-slow': {
        A1: { candidate_id: 'c-slow', assessment_id: 'a1', question_id: 'A1', auto_score: 50, rubric_hits: null, final_score: null, reviewer_comment: null, reviewed_by: null, reviewed_at: null },
        B1: { candidate_id: 'c-slow', assessment_id: 'a1', question_id: 'B1', auto_score: 0, rubric_hits: null, final_score: null, reviewer_comment: null, reviewed_by: null, reviewed_at: null },
      },
    };
    const single = rankSummary([slowElapsedZeroActive, fastElapsedSlowActive], { a1: questions }, tieMarks, { a1: assessment });
    expect(single.isCrossVariation).toBe(false);
    expect(single.rows[0].candidate.id).toBe('c-fast');
    expect(single.rows[0].rank).toBe(1);
    expect(single.rows[1].rank).toBe(1);

    // Cross-variation suppresses rank
    const assessment2: Assessment = { ...assessment, id: 'a2', slug: '2026-q4-edsh', title: 'EDSH Variation' };
    const q2: Question[] = [{ ...questions[0], assessment_id: 'a2', max_score: 100 }];
    const otherVarCand: Candidate = { ...mkCand('c-v2', 'Other Batch', 'submitted', 1000), assessment_id: 'a2' };
    const crossMarks = {
      ...tieMarks,
      'c-v2': {
        A1: { candidate_id: 'c-v2', assessment_id: 'a2', question_id: 'A1', auto_score: 90, rubric_hits: null, final_score: null, reviewer_comment: null, reviewed_by: null, reviewed_at: null },
      },
    };
    const cross = rankSummary(
      [fastElapsedSlowActive, otherVarCand],
      { a1: questions, a2: q2 },
      crossMarks,
      { a1: assessment, a2: assessment2 },
    );
    expect(cross.isCrossVariation).toBe(true);
    expect(cross.rows.every((r) => r.rank === null)).toBe(true);
  });

  it('does not rank submitted candidates with comment-only or partial marks', () => {
    const commentOnly = mkCand('c-comment', 'Comment Only', 'submitted', 1000);
    const partial = mkCand('c-partial', 'Partial Score', 'submitted', 1000);
    const complete = mkCand('c-full', 'Complete Score', 'submitted', 1000);

    const marks: Record<string, Record<string, Mark>> = {
      'c-comment': {
        A1: { candidate_id: 'c-comment', assessment_id: 'a1', question_id: 'A1', auto_score: null, rubric_hits: null, final_score: null, reviewer_comment: 'Needs review', reviewed_by: null, reviewed_at: null },
      },
      'c-partial': {
        A1: { candidate_id: 'c-partial', assessment_id: 'a1', question_id: 'A1', auto_score: 40, rubric_hits: null, final_score: null, reviewer_comment: null, reviewed_by: null, reviewed_at: null },
      },
      'c-full': {
        A1: { candidate_id: 'c-full', assessment_id: 'a1', question_id: 'A1', auto_score: 40, rubric_hits: null, final_score: null, reviewer_comment: null, reviewed_by: null, reviewed_at: null },
        B1: { candidate_id: 'c-full', assessment_id: 'a1', question_id: 'B1', auto_score: 30, rubric_hits: null, final_score: null, reviewer_comment: null, reviewed_by: null, reviewed_at: null },
      },
    };

    const { rows } = rankSummary([commentOnly, partial, complete], { a1: questions }, marks, { a1: assessment });
    const byId = Object.fromEntries(rows.map((r) => [r.candidate.id, r]));
    expect(byId['c-full'].rank).toBe(1);
    expect(byId['c-full'].hasCompleteMarks).toBe(true);
    expect(byId['c-comment'].hasMarks).toBe(false);
    expect(byId['c-comment'].rank).toBeNull();
    expect(byId['c-partial'].hasMarks).toBe(true);
    expect(byId['c-partial'].hasCompleteMarks).toBe(false);
    expect(byId['c-partial'].rank).toBeNull();
  });
});
