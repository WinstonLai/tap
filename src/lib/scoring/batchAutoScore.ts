import { fetchAllRows } from '../paginate';
import { supabase } from '../supabase';
import type { Answer, AnswerKey, Candidate, Mark, Question } from '../types';
import { computeAutoMarks } from './marking';

const CANDIDATE_BATCH_SIZE = 20;
const MARKS_UPSERT_CHUNK = 200;

/**
 * Computes and persists keyword rubric auto-scores for submitted candidates in bounded batches
 * (avoiding HTTP 414 URI limits and huge single-response PostgREST payloads).
 */
export async function autoScoreSubmittedCandidates(
  submitted: Candidate[],
  onProgress?: (message: string) => void,
): Promise<void> {
  if (!submitted.length) return;
  onProgress?.(`Auto-scoring ${submitted.length} submitted candidate(s)…`);

  const assessmentIds = [...new Set(submitted.map((c) => c.assessment_id))];
  const [keyRows, qRows] = await Promise.all([
    fetchAllRows<AnswerKey>((from, to) =>
      supabase
        .from('answer_key')
        .select('*')
        .in('assessment_id', assessmentIds)
        .order('assessment_id')
        .order('question_id')
        .range(from, to),
    ),
    fetchAllRows<Question>((from, to) =>
      supabase
        .from('questions')
        .select('*')
        .in('assessment_id', assessmentIds)
        .order('assessment_id')
        .order('sort_order')
        .order('id', { ascending: true })
        .range(from, to),
    ),
  ]);

  const keysByAssessment: Record<string, Record<string, AnswerKey>> = {};
  for (const k of keyRows) (keysByAssessment[k.assessment_id] ??= {})[k.question_id] = k;
  const freshQsByAssessment: Record<string, Question[]> = {};
  for (const q of qRows) (freshQsByAssessment[q.assessment_id] ??= []).push(q);

  for (let i = 0; i < submitted.length; i += CANDIDATE_BATCH_SIZE) {
    const batch = submitted.slice(i, i + CANDIDATE_BATCH_SIZE);
    const batchIds = batch.map((c) => c.id);
    onProgress?.(
      `Auto-scoring candidates ${i + 1}–${Math.min(i + CANDIDATE_BATCH_SIZE, submitted.length)} of ${submitted.length}…`,
    );

    const [ansRows, existingMarksRows] = await Promise.all([
      fetchAllRows<
        Pick<Answer, 'candidate_id' | 'assessment_id' | 'question_id' | 'rich_text_json' | 'code' | 'diagram_scene'>
      >((from, to) =>
        supabase
          .from('answers')
          .select('candidate_id,assessment_id,question_id,rich_text_json,code,diagram_scene')
          .in('candidate_id', batchIds)
          .order('candidate_id')
          .order('question_id')
          .range(from, to),
      ),
      fetchAllRows<Mark>((from, to) =>
        supabase
          .from('marks')
          .select('*')
          .in('candidate_id', batchIds)
          .order('candidate_id')
          .order('question_id')
          .range(from, to),
      ),
    ]);

    const answersByCand: Record<string, Record<string, Pick<Answer, 'rich_text_json' | 'code' | 'diagram_scene'>>> = {};
    for (const a of ansRows) (answersByCand[a.candidate_id] ??= {})[a.question_id] = a;
    const freshMarksByCand: Record<string, Record<string, Mark>> = {};
    for (const m of existingMarksRows) (freshMarksByCand[m.candidate_id] ??= {})[m.question_id] = m;

    const upserts = [];
    for (const c of batch) {
      const qs = freshQsByAssessment[c.assessment_id] ?? [];
      const { changed } = computeAutoMarks(
        c.id,
        c.assessment_id,
        qs,
        keysByAssessment[c.assessment_id] ?? {},
        answersByCand[c.id] ?? {},
        freshMarksByCand[c.id] ?? {},
      );
      upserts.push(...changed);
    }

    for (let u = 0; u < upserts.length; u += MARKS_UPSERT_CHUNK) {
      const { error: upErr } = await supabase
        .from('marks')
        .upsert(upserts.slice(u, u + MARKS_UPSERT_CHUNK), { onConflict: 'candidate_id,question_id' });
      if (upErr) throw upErr;
    }
  }
}
