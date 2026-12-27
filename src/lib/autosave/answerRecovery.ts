// Determines whether locally cached unsynced edits should override a server answer row.
import type { Answer } from '../types';

export interface LocalPendingEntry<T> {
  patch: T;
  editedAt: number; // epoch ms
  channel?: 'main' | 'code' | 'rich_text' | 'diagram';
  questionId?: string;
  /** Server updated_at observed when the edit was created (clock-skew-safe recovery). */
  baseServerUpdatedAt?: string | null;
}

export function createEmptyAnswer(
  candidateId: string,
  assessmentId: string,
  questionId: string,
  updatedAt = new Date().toISOString(),
): Answer {
  return {
    candidate_id: candidateId,
    assessment_id: assessmentId,
    question_id: questionId,
    rich_text_json: null,
    rich_text_html: null,
    rich_text_plain: null,
    code: null,
    code_language: 'sql',
    diagram_scene: null,
    diagram_png: null,
    updated_at: updatedAt,
  };
}

export function shouldApplyRecovered(
  localEditedAt: number | undefined,
  serverUpdatedAt: string | null | undefined,
  baseServerUpdatedAt?: string | null,
): boolean {
  if (!localEditedAt || !Number.isFinite(localEditedAt)) return false;
  if (!serverUpdatedAt) return true;
  // If we recorded the exact server version the local edit was based on and the server hasn't moved on,
  // recover regardless of client-vs-server clock skew.
  if (baseServerUpdatedAt !== undefined && baseServerUpdatedAt === serverUpdatedAt) {
    return true;
  }
  const serverMs = Date.parse(serverUpdatedAt);
  if (Number.isNaN(serverMs)) return true;
  return localEditedAt > serverMs;
}
