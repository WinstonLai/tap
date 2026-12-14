import type { Assessment, Candidate, Mark, Question } from './types';
import { buildCsv } from './csv';
import { elapsedSeconds, formatDateTime, formatDuration } from './format';
import { effectiveScore } from './marking';

export interface SummaryRow {
  rank: number | null;
  candidate: Candidate;
  assessmentTitle: string;
  cycleName: string;
  sectionScores: Record<string, number | null>;
  total: number | null;
  maxTotal: number;
  hasMarks: boolean;
  elapsed: number | null;
}

/**
 * Competition ranking of candidates:
 * - Only candidates with status === 'submitted' AND at least one mark row receive a rank (ties share a rank).
 * - Ranks are only computed when all candidates belong to a single assessment variation; across multiple
 *   variations (`isCrossVariation === true`), `rank` is suppressed (`null`) because variations are not directly comparable.
 * - Ties are ordered by tamper-resistant server-stamped `elapsed` time first, then `active_seconds`, then name/email.
 * - Unranked candidates (in progress, not started, or unmarked submitted) follow sorted by name/email.
 */
export function rankSummary(
  candidates: Candidate[],
  questionsByAssessment: Record<string, Question[]>,
  marksByCandidate: Record<string, Record<string, Mark>>,
  assessmentsById: Record<string, Assessment | undefined>,
): { rows: SummaryRow[]; sectionCodes: string[]; isCrossVariation: boolean } {
  const distinctAssessments = new Set(candidates.map((c) => c.assessment_id));
  const isCrossVariation = distinctAssessments.size > 1;

  const allSectionSet = new Set<string>();
  for (const c of candidates) {
    for (const q of questionsByAssessment[c.assessment_id] ?? []) {
      allSectionSet.add(q.section);
    }
  }
  const sectionCodes = [...allSectionSet].sort();

  const rawRows: SummaryRow[] = candidates.map((c) => {
    const qs = questionsByAssessment[c.assessment_id] ?? [];
    const cMarks = marksByCandidate[c.id] ?? {};
    const hasMarks = Object.keys(cMarks).length > 0;
    const assessment = assessmentsById[c.assessment_id];
    const maxTotal = qs.reduce((s, q) => s + Number(q.max_score), 0) || Number(assessment?.total_marks ?? 100);

    const sectionScores: Record<string, number | null> = {};
    for (const sec of sectionCodes) {
      const secQs = qs.filter((q) => q.section === sec);
      if (!secQs.length || !hasMarks) {
        sectionScores[sec] = null;
      } else {
        const sum = secQs.reduce((s, q) => s + effectiveScore(cMarks[q.id]), 0);
        sectionScores[sec] = Math.round(sum * 10) / 10;
      }
    }

    const total = hasMarks
      ? Math.round(qs.reduce((s, q) => s + effectiveScore(cMarks[q.id]), 0) * 10) / 10
      : null;

    return {
      rank: null,
      candidate: c,
      assessmentTitle: assessment?.title ?? 'Unknown variation',
      cycleName: assessment?.cycle_name ?? '—',
      sectionScores,
      total,
      maxTotal,
      hasMarks,
      elapsed: elapsedSeconds(c.started_at, c.submitted_at),
    };
  });

  const tieBreak = (a: SummaryRow, b: SummaryRow) =>
    (b.total! - a.total!) ||
    ((a.elapsed ?? Number.POSITIVE_INFINITY) - (b.elapsed ?? Number.POSITIVE_INFINITY)) ||
    (a.candidate.active_seconds - b.candidate.active_seconds) ||
    (a.candidate.full_name || a.candidate.email).localeCompare(b.candidate.full_name || b.candidate.email);

  const scoredSubmitted = rawRows
    .filter((r) => r.candidate.status === 'submitted' && r.hasMarks && r.total !== null)
    .sort(tieBreak);

  if (!isCrossVariation) {
    let prevScore: number | null = null;
    let prevRank = 0;
    scoredSubmitted.forEach((r, idx) => {
      if (prevScore !== null && r.total === prevScore) {
        r.rank = prevRank;
      } else {
        r.rank = idx + 1;
        prevRank = r.rank;
        prevScore = r.total;
      }
    });
  }

  const scoredSet = new Set(scoredSubmitted);
  const unranked = rawRows
    .filter((r) => !scoredSet.has(r))
    .sort((a, b) => (a.candidate.full_name || a.candidate.email).localeCompare(b.candidate.full_name || b.candidate.email));

  return { rows: [...scoredSubmitted, ...unranked], sectionCodes, isCrossVariation };
}

export function buildSummaryCsv(
  candidates: Candidate[],
  questionsByAssessment: Record<string, Question[]>,
  marksByCandidate: Record<string, Record<string, Mark>>,
  assessmentsById: Record<string, Assessment | undefined>,
): string {
  const { rows, sectionCodes } = rankSummary(candidates, questionsByAssessment, marksByCandidate, assessmentsById);

  const headers = [
    'Rank',
    'Name',
    'Email',
    'Cycle',
    'Variation',
    'Status',
    ...sectionCodes.map((s) => `Section ${s}`),
    'Total',
    'Max',
    'Active Time',
    'Elapsed Time',
    'Submitted At',
  ];

  const dataRows = rows.map((r) => [
    r.rank ?? '',
    r.candidate.full_name ?? '',
    r.candidate.email,
    r.cycleName,
    r.assessmentTitle,
    r.candidate.status,
    ...sectionCodes.map((s) => (r.sectionScores[s] === null ? '' : r.sectionScores[s])),
    r.hasMarks && r.total !== null ? r.total : 'not marked',
    r.maxTotal,
    formatDuration(r.candidate.active_seconds),
    r.elapsed !== null ? formatDuration(r.elapsed) : '—',
    formatDateTime(r.candidate.submitted_at),
  ]);

  return buildCsv(headers, dataRows);
}
