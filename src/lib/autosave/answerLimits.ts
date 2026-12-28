import type { Answer, AnswerPatch, DiagramScene } from '../types';

// Exact UTF-8 byte limits mirroring supabase/migrations/003_answer_limits_and_integrity_triggers.sql.
export const MAX_CODE_BYTES = 200_000;
export const MAX_RICH_TEXT_JSON_BYTES = 2_000_000;
export const MAX_DIAGRAM_SCENE_BYTES = 15_000_000;
export const MAX_CANDIDATE_TOTAL_BYTES = 15_000_000;
export const LARGE_UPLOAD_WARN_BYTES = 5_000_000;

const encoder = new TextEncoder();

export function utf8ByteLength(text: string): number {
  return encoder.encode(text).length;
}

export function measureFieldBytes(value: unknown): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'string') return utf8ByteLength(value);
  try {
    return utf8ByteLength(JSON.stringify(value));
  } catch {
    return 0;
  }
}

export function measureDiagramBytes(scene: DiagramScene | null | undefined): number {
  if (!scene) return 0;
  return measureFieldBytes(scene);
}

export function measureAnswerBytes(answer: Partial<Answer> | null | undefined): number {
  if (!answer) return 0;
  return (
    measureFieldBytes(answer.code) +
    measureFieldBytes(answer.rich_text_json) +
    measureFieldBytes(answer.diagram_scene)
  );
}

export function measurePatchBytes(patch: AnswerPatch): number {
  return (
    measureFieldBytes(patch.code) +
    measureFieldBytes(patch.rich_text_json) +
    measureFieldBytes(patch.diagram_scene)
  );
}

export function formatByteSize(bytes: number): string {
  const safe = Math.max(0, bytes);
  if (safe >= 1_000_000) {
    return `${(safe / 1_000_000).toFixed(1)} MB`;
  }
  if (safe >= 1_000) {
    return `${Math.round(safe / 1_000)} KB`;
  }
  return `${safe} B`;
}

/**
 * Validates an outgoing answer patch against the exact per-column and per-candidate total
 * storage caps enforced by Postgres (`003_answer_limits_and_integrity_triggers.sql`).
 *
 * Returns a user-facing permanent error message if any limit is exceeded, or `null` if valid.
 * Shrinking an answer that is already above the total cap is permitted (matching the DB trigger).
 */
export function validatePatchLimits(
  questionId: string,
  patch: AnswerPatch,
  allAnswers?: Record<string, Answer>,
  previousServerRowBytes?: number,
): string | null {
  if ('code' in patch) {
    const codeBytes = measureFieldBytes(patch.code);
    if (codeBytes > MAX_CODE_BYTES) {
      return `Code in ${questionId} is ${formatByteSize(codeBytes)}, which exceeds the ${formatByteSize(MAX_CODE_BYTES)} maximum allowed size. Please shorten your code to save.`;
    }
  }

  if ('rich_text_json' in patch) {
    const rtBytes = measureFieldBytes(patch.rich_text_json);
    if (rtBytes > MAX_RICH_TEXT_JSON_BYTES) {
      return `Written response in ${questionId} is ${formatByteSize(rtBytes)}, which exceeds the ${formatByteSize(MAX_RICH_TEXT_JSON_BYTES)} maximum allowed size. Please shorten your text to save.`;
    }
  }

  if ('diagram_scene' in patch) {
    const diagBytes = measureFieldBytes(patch.diagram_scene);
    if (diagBytes > MAX_DIAGRAM_SCENE_BYTES) {
      return `Diagram in ${questionId} is ${formatByteSize(diagBytes)}, which exceeds the ${formatByteSize(MAX_DIAGRAM_SCENE_BYTES)} maximum allowed size. Try removing large pasted images to save.`;
    }
  }

  if (allAnswers) {
    const existingRow = allAnswers[questionId];
    const oldSize = previousServerRowBytes !== undefined ? previousServerRowBytes : measureAnswerBytes(existingRow);
    const nextRow: Partial<Answer> = {
      ...(existingRow ?? {}),
      ...patch,
    };
    const newSize = measureAnswerBytes(nextRow);
    let otherBytes = 0;
    for (const [qid, row] of Object.entries(allAnswers)) {
      if (qid === questionId) continue;
      otherBytes += measureAnswerBytes(row);
    }
    if (otherBytes + newSize > MAX_CANDIDATE_TOTAL_BYTES && newSize > oldSize) {
      return `Your total saved answers (${formatByteSize(otherBytes + newSize)}) exceed the ${formatByteSize(MAX_CANDIDATE_TOTAL_BYTES)} limit. Try removing large pasted images from diagrams.`;
    }
  }

  return null;
}
