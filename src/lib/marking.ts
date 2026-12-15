import type { Answer, AnswerKey, DiagramScene, Mark, Question, RubricHit, RubricItem } from './types';
import { checkRegexSafety } from '../../supabase/functions/_shared/ai/validator';
import { hasDiagramContent } from './diagramScene';

// rich_text_plain is deliberately not read: derive plain text from rich_text_json so candidates
// cannot stuff hidden keywords via the REST API.
type AnswerLike = Pick<Answer, 'rich_text_json' | 'code' | 'diagram_scene'> | null | undefined;

export const MAX_SCAN_CHARS = 20_000;
export const MAX_TIPTAP_DEPTH = 40;
const MAX_SCAN_NODES = 10_000;

const END_OF_BLOCK = Symbol('end of block');
const BLOCK_NODES = new Set([
  'paragraph', 'heading', 'blockquote', 'codeBlock', 'listItem', 'bulletList', 'orderedList',
  'table', 'tableRow', 'tableCell', 'tableHeader',
]);

/** Iterative Tiptap document walker (stack-safe and depth-capped to match reviewer rendering). */
export function richTextToPlain(doc: unknown, limit = MAX_SCAN_CHARS): string {
  const out: string[] = [];
  let length = 0;
  let visited = 0;
  const stack: Array<{ node: unknown; depth: number } | typeof END_OF_BLOCK> = [{ node: doc, depth: 0 }];
  while (stack.length && length < limit && visited < MAX_SCAN_NODES) {
    const item = stack.pop();
    if (item === END_OF_BLOCK) { out.push('\n'); length += 1; continue; }
    if (!item || !item.node || typeof item.node !== 'object' || item.depth > MAX_TIPTAP_DEPTH) continue;
    visited += 1;
    const node = item.node as { type?: unknown; text?: unknown; content?: unknown };
    if (node.type === 'text') {
      if (typeof node.text === 'string') { out.push(node.text); length += node.text.length; }
      continue;
    }
    if (node.type === 'hardBreak') { out.push('\n'); length += 1; continue; }
    if (typeof node.type === 'string' && BLOCK_NODES.has(node.type)) stack.push(END_OF_BLOCK);
    if (Array.isArray(node.content)) {
      for (let i = node.content.length - 1; i >= 0; i--) {
        stack.push({ node: node.content[i], depth: item.depth + 1 });
      }
    }
  }
  return out.join('').slice(0, limit);
}

/** Parses a CSS color into RGBA channels (0-255, alpha 0-1) for common hex/rgb/hsl/named values. */
function parseCssColor(rawColor: unknown): { r: number; g: number; b: number; a: number } | null {
  if (typeof rawColor !== 'string') return null;
  const c = rawColor.trim().toLowerCase();
  if (!c) return null;
  if (c === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  if (c === 'white' || c === 'snow' || c === 'ivory') return { r: 255, g: 255, b: 255, a: 1 };

  const hex = c.match(/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/);
  if (hex) {
    const h = hex[1];
    let r: number;
    let g: number;
    let b: number;
    let a = 1;
    if (h.length === 3 || h.length === 4) {
      r = parseInt(h[0] + h[0], 16);
      g = parseInt(h[1] + h[1], 16);
      b = parseInt(h[2] + h[2], 16);
      if (h.length === 4) a = parseInt(h[3] + h[3], 16) / 255;
    } else {
      r = parseInt(h.slice(0, 2), 16);
      g = parseInt(h.slice(2, 4), 16);
      b = parseInt(h.slice(4, 6), 16);
      if (h.length === 8) a = parseInt(h.slice(6, 8), 16) / 255;
    }
    return { r, g, b, a };
  }

  const rgb = c.match(/^rgba?\(\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/);
  if (rgb) {
    const parseCh = (tok: string) => (tok.endsWith('%') ? (parseFloat(tok) / 100) * 255 : parseFloat(tok));
    const r = parseCh(rgb[1]);
    const g = parseCh(rgb[2]);
    const b = parseCh(rgb[3]);
    const a = rgb[4] === undefined ? 1 : rgb[4].endsWith('%') ? parseFloat(rgb[4]) / 100 : parseFloat(rgb[4]);
    return Number.isFinite(a) ? { r, g, b, a } : null;
  }

  const hsl = c.match(/^hsla?\(\s*[0-9.]+(?:deg|rad|grad|turn)?\s*[,\s]\s*([0-9.]+)%\s*[,\s]\s*([0-9.]+)%(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/);
  if (hsl) {
    const l = parseFloat(hsl[2]);
    const a = hsl[3] === undefined ? 1 : hsl[3].endsWith('%') ? parseFloat(hsl[3]) / 100 : parseFloat(hsl[3]);
    if (!Number.isFinite(a)) return null;
    const v = Math.round((l / 100) * 255);
    return { r: v, g: v, b: v, a };
  }

  return null;
}

function isTransparentColor(rawColor: unknown): boolean {
  const parsed = parseCssColor(rawColor);
  return parsed !== null && parsed.a <= 0.05;
}

function isNearWhiteColor(rawColor: unknown): boolean {
  const parsed = parseCssColor(rawColor);
  return parsed !== null && parsed.a > 0.05 && parsed.r >= 248 && parsed.g >= 248 && parsed.b >= 248;
}

const BACKING_SHAPE_TYPES = new Set(['rectangle', 'diamond', 'ellipse', 'frame']);

/** Extracts visible text labels from an Excalidraw scene (ignores deleted, hidden, white-on-white, and spoofed elements). */
export function extractDiagramText(scene: DiagramScene | null | undefined, limit = MAX_SCAN_CHARS): string {
  const elements = scene?.elements;
  if (!Array.isArray(elements)) return '';
  const parts: string[] = [];
  let length = 0;

  // Track earlier non-white filled shapes so legitimate white text on colored containers (e.g. ERD table headers) stays readable
  const backingShapes: Array<{ id: string | null; x: number; y: number; w: number; h: number }> = [];
  const backingById = new Set<string>();

  for (const el of elements) {
    if (!el || typeof el !== 'object' || el.isDeleted) continue;

    if (typeof el.type === 'string' && BACKING_SHAPE_TYPES.has(el.type)) {
      const bg = el.backgroundColor;
      const op = el.opacity === undefined ? 100 : Number(el.opacity);
      const x = Number(el.x);
      const y = Number(el.y);
      const w = Number(el.width);
      const h = Number(el.height);
      if (
        typeof bg === 'string' &&
        bg.trim() &&
        !isTransparentColor(bg) &&
        !isNearWhiteColor(bg) &&
        Number.isFinite(op) &&
        op > 5 &&
        Number.isFinite(w) &&
        w > 0 &&
        Number.isFinite(h) &&
        h > 0
      ) {
        const id = typeof el.id === 'string' ? el.id : null;
        if (id) backingById.add(id);
        if (Number.isFinite(x) && Number.isFinite(y)) {
          backingShapes.push({ id, x, y, w, h });
        }
      }
      continue;
    }

    if (el.type !== 'text') continue;
    const opacity = el.opacity === undefined ? 100 : Number(el.opacity);
    if (!Number.isFinite(opacity) || opacity <= 5) continue;
    const fontSize = el.fontSize === undefined ? 16 : Number(el.fontSize);
    if (!Number.isFinite(fontSize) || fontSize <= 1) continue;
    if (isTransparentColor(el.strokeColor)) continue;
    if (el.width !== undefined && (!Number.isFinite(Number(el.width)) || Number(el.width) <= 0)) continue;
    if (el.height !== undefined && (!Number.isFinite(Number(el.height)) || Number(el.height) <= 0)) continue;

    // White/near-white text is only visible if bound to or overlapping an earlier non-white filled shape
    if (isNearWhiteColor(el.strokeColor)) {
      const boundId = typeof el.containerId === 'string' ? el.containerId : null;
      let hasContrastBacking = Boolean(boundId && backingById.has(boundId));
      if (!hasContrastBacking && backingShapes.length > 0) {
        const tx = Number(el.x);
        const ty = Number(el.y);
        const tw = Number.isFinite(Number(el.width)) ? Number(el.width) : 0;
        const th = Number.isFinite(Number(el.height)) ? Number(el.height) : 0;
        if (Number.isFinite(tx) && Number.isFinite(ty)) {
          const cx = tx + tw / 2;
          const cy = ty + th / 2;
          hasContrastBacking = backingShapes.some(
            (b) =>
              (tx >= b.x - 4 && tx <= b.x + b.w + 4 && ty >= b.y - 4 && ty <= b.y + b.h + 4) ||
              (cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h),
          );
        }
      }
      if (!hasContrastBacking) continue;
    }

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
