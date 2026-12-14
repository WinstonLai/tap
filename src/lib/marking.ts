import type { Answer, AnswerKey, DiagramScene, Mark, Question, RubricHit, RubricItem } from './types';
import { checkRegexSafety } from '../../supabase/functions/_shared/ai/validator';
import { hasDiagramContent } from './diagramScene';

// rich_text_plain is deliberately not read: derive plain text from rich_text_json so candidates
// cannot stuff hidden keywords via the REST API.
type AnswerLike = Pick<Answer, 'rich_text_json' | 'code' | 'diagram_scene'> | null | undefined;

export const MAX_SCAN_CHARS = 20_000;

const END_OF_BLOCK = Symbol('end of block');
const BLOCK_NODES = new Set([
  'paragraph', 'heading', 'blockquote', 'codeBlock', 'listItem', 'bulletList', 'orderedList',
  'table', 'tableRow', 'tableCell', 'tableHeader',
]);

/** Iterative Tiptap document walker (stack-safe on deeply nested candidate JSON). */
export function richTextToPlain(doc: unknown, limit = MAX_SCAN_CHARS): string {
  const out: string[] = [];
  let length = 0;
  const stack: unknown[] = [doc];
  while (stack.length && length < limit) {
    const item = stack.pop();
    if (item === END_OF_BLOCK) { out.push('\n'); length += 1; continue; }
    if (!item || typeof item !== 'object') continue;
    const node = item as { type?: unknown; text?: unknown; content?: unknown };
    if (node.type === 'text') {
      if (typeof node.text === 'string') { out.push(node.text); length += node.text.length; }
      continue;
    }
    if (node.type === 'hardBreak') { out.push('\n'); length += 1; continue; }
    if (typeof node.type === 'string' && BLOCK_NODES.has(node.type)) stack.push(END_OF_BLOCK);
    if (Array.isArray(node.content)) {
      for (let i = node.content.length - 1; i >= 0; i--) stack.push(node.content[i]);
    }
  }
  return out.join('').slice(0, limit);
}

/** Extracts visible text labels from an Excalidraw scene (ignores deleted, hidden, and spoofed elements). */
export function extractDiagramText(scene: DiagramScene | null | undefined, limit = MAX_SCAN_CHARS): string {
  const elements = scene?.elements;
  if (!Array.isArray(elements)) return '';
  const parts: string[] = [];
  let length = 0;
  for (const el of elements) {
    if (!el || typeof el !== 'object' || el.type !== 'text' || el.isDeleted) continue;
    const opacity = el.opacity === undefined ? 100 : Number(el.opacity);
    if (!Number.isFinite(opacity) || opacity <= 5) continue;
    const fontSize = el.fontSize === undefined ? 16 : Number(el.fontSize);
    if (!Number.isFinite(fontSize) || fontSize <= 1) continue;
    if (typeof el.strokeColor === 'string' && el.strokeColor.trim().toLowerCase() === 'transparent') continue;
    if (el.width !== undefined && (!Number.isFinite(Number(el.width)) || Number(el.width) <= 0)) continue;
    if (el.height !== undefined && (!Number.isFinite(Number(el.height)) || Number(el.height) <= 0)) continue;
    // Always read rendered `el.text` (never `el.originalText`, which Excalidraw does not render on canvas)
    const text = typeof el.text === 'string' ? el.text : '';
    if (!text) continue;
    parts.push(text);
    length += text.length + 1;
    if (length >= limit) break;
  }
  return parts.join('\n').slice(0, limit);
}

export function answerSources(answer: AnswerLike, limit = MAX_SCAN_CHARS, allowDiagram = true) {
  const text = richTextToPlain(answer?.rich_text_json, limit);
  const code = (answer?.code ?? '').slice(0, limit);
  const diagram = allowDiagram ? extractDiagramText(answer?.diagram_scene, limit) : '';
  return { text, code, diagram, any: [text, code, diagram].join('\n') };
}

export function isAnswered(answer: AnswerLike): boolean {
  const s = answerSources(answer, 2000);
  return Boolean(s.text.trim() || s.code.trim() || hasDiagramContent(answer?.diagram_scene));
}

function safeRegex(pattern: string): RegExp | null {
  if (checkRegexSafety(pattern)) return null;
  try {
    return new RegExp(pattern, 'i');
  } catch {
    return null;
  }
}

export function scoreAnswer(
  answer: AnswerLike,
  rubric: RubricItem[],
  maxScore: number,
  answerType?: Question['answer_type'],
): { score: number; hits: RubricHit[] } {
  const allowDiagram = answerType === undefined || answerType === 'diagram_plus_text';
  const sources = answerSources(answer, MAX_SCAN_CHARS, allowDiagram);
  const hits = (Array.isArray(rubric) ? rubric : []).map((item) => {
    const srcKey = item.source === 'text' || item.source === 'code' || item.source === 'diagram' ? item.source : 'any';
    const usedCodeFallback = srcKey === 'code' && !sources.code.trim();
    let haystack = usedCodeFallback ? sources.text : sources[srcKey];
    if (srcKey === 'text' && allowDiagram) haystack = `${sources.text}\n${sources.diagram}`;
    const patterns = Array.isArray(item.patterns) ? item.patterns : [];
    const regexes = patterns.map(safeRegex).filter((r): r is RegExp => r !== null);
    const matched =
      haystack.trim().length > 0 &&
      regexes.length > 0 &&
      (item.match === 'all' ? regexes.every((r) => r.test(haystack)) : regexes.some((r) => r.test(haystack)));
    const pts = Number(item.points) || 0;
    return {
      id: item.id,
      label: item.label,
      points: pts,
      matched,
      ...(usedCodeFallback && matched ? { matchedViaFallback: true } : {}),
    };
  });
  const raw = hits.reduce((sum, h) => sum + (h.matched ? h.points : 0), 0);
  return { score: Math.max(0, Math.min(maxScore, Math.round(raw * 10) / 10)), hits };
}

export type AutoMarkRow = Pick<Mark, 'candidate_id' | 'assessment_id' | 'question_id' | 'auto_score' | 'rubric_hits'>;

export function computeAutoMarks(
  candidateId: string,
  assessmentId: string,
  questions: Array<Pick<Question, 'id' | 'max_score'> & Partial<Pick<Question, 'answer_type'>>>,
  keys: Record<string, Pick<AnswerKey, 'rubric'> | undefined>,
  answers: Record<string, AnswerLike>,
  marks: Record<string, Mark | undefined>,
): { changed: AutoMarkRow[]; marks: Record<string, Mark> } {
  const next = { ...marks } as Record<string, Mark>;
  const changed: AutoMarkRow[] = [];
  for (const q of questions) {
    const key = keys[q.id];
    if (!key) continue;
    const { score, hits } = scoreAnswer(answers[q.id], key.rubric, Number(q.max_score), q.answer_type);
    const prev = marks[q.id];
    if (!prev || Number(prev.auto_score) !== score || JSON.stringify(prev.rubric_hits) !== JSON.stringify(hits)) {
      changed.push({
        candidate_id: candidateId,
        assessment_id: assessmentId,
        question_id: q.id,
        auto_score: score,
        rubric_hits: hits,
      });
      next[q.id] = {
        ...(prev ?? { final_score: null, reviewer_comment: null, reviewed_by: null, reviewed_at: null }),
        candidate_id: candidateId,
        assessment_id: assessmentId,
        question_id: q.id,
        auto_score: score,
        rubric_hits: hits,
      };
    }
  }
  return { changed, marks: next };
}

export function effectiveScore(mark: Pick<Mark, 'final_score' | 'auto_score'> | undefined): number {
  if (!mark) return 0;
  return Number(mark.final_score ?? mark.auto_score ?? 0);
}

export function sectionTotals(questions: Question[], marks: Record<string, Mark | undefined>) {
  const bySection = new Map<string, { title: string; score: number; max: number }>();
  for (const q of questions) {
    const cur = bySection.get(q.section) ?? { title: q.section_title, score: 0, max: 0 };
    cur.score += effectiveScore(marks[q.id]);
    cur.max += Number(q.max_score);
    bySection.set(q.section, cur);
  }
  const total = [...bySection.values()].reduce((s, v) => s + v.score, 0);
  const max = [...bySection.values()].reduce((s, v) => s + v.max, 0);
  return { sections: bySection, total: Math.round(total * 10) / 10, max };
}
