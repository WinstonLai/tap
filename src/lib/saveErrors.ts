import { formatByteSize, LARGE_UPLOAD_WARN_BYTES } from './answerLimits';

// Classifies Supabase save errors into permanent (retrying cannot fix) vs transient/retryable.
export function isPermanentSaveError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; status?: unknown; message?: unknown };
  const code = String(e.code ?? '');
  const msg = String(e.message ?? '');
  if (Number(e.status) === 413) return true;
  // Postgres check_violation (23514), string_data_right_truncation (22001), invalid_text_representation (22P02),
  // foreign_key_violation (23503), RLS insufficient_privilege (42501)
  if (/^(23514|22001|22P02|23503|42501)$/.test(code)) return true;
  if (/answers_size_limits|answers_diagram_png_format|answers_total_size_limit|row-level security|payload too large|request entity too large|\b413\b/i.test(msg)) {
    return true;
  }
  return false;
}

export function isNetworkSaveError(err: unknown): boolean {
  const msg =
    typeof err === 'string'
      ? err
      : err && typeof err === 'object' && 'message' in err
        ? String((err as { message: unknown }).message)
        : String(err ?? '');
  if (/failed to fetch|networkerror|load failed|fetch failed|err_internet_disconnected|econnreset|network request failed/i.test(msg)) {
    return true;
  }
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export function describeSaveError(err: unknown, options?: { payloadBytes?: number }): string {
  const msg = err && typeof err === 'object' && 'message' in err ? String((err as { message: unknown }).message) : String(err);
  if (/answers_total_size_limit/i.test(msg)) {
    return 'Your total saved answers exceed the 15 MB limit. Try removing large pasted images from diagrams.';
  }
  if (/answers_size_limits|answers_diagram_png_format|payload too large|request entity too large|\b413\b/i.test(msg)) {
    return 'This answer exceeds the maximum allowed size. Try shortening text or removing pasted images.';
  }
  if (/row-level security|ACCESS_EXPIRED|42501/i.test(msg)) {
    return 'Saving is blocked because your access window has ended, the assessment is unavailable, or it has already been submitted.';
  }
  if (isNetworkSaveError(err)) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return 'You appear to be offline. Your edits are backed up in this browser and will auto-save when your connection returns.';
    }
    if (options?.payloadBytes && options.payloadBytes > LARGE_UPLOAD_WARN_BYTES) {
      return `Could not upload this large answer (${formatByteSize(options.payloadBytes)}) — retrying automatically. If this keeps failing, try removing pasted images.`;
    }
    return 'Connection interrupted while saving. Your edits are backed up locally and will retry automatically.';
  }
  return msg || 'Could not save your changes.';
}

/** Maps raw candidate RPC exception codes (submit_assessment / heartbeat) to plain user-facing messages. */
export function describeCandidateRpcError(err: unknown): string {
  const msg =
    typeof err === 'string'
      ? err
      : err && typeof err === 'object' && 'message' in err
        ? String((err as { message: unknown }).message)
        : String(err ?? '');
  if (/ACCESS_EXPIRED/i.test(msg)) {
    return 'Your access window has ended (or your account was disabled), so this assessment can no longer be submitted. Your saved answers remain recorded — please contact the hiring team.';
  }
  if (/ASSESSMENT_UNAVAILABLE/i.test(msg)) {
    return 'This assessment is currently unavailable for submission. Please contact the hiring team.';
  }
  if (/ACCESS_NOT_STARTED/i.test(msg)) {
    return 'Your assessment access window has not opened yet.';
  }
  if (/Not a candidate account/i.test(msg)) {
    return 'This account is not registered as an active candidate.';
  }
  if (isNetworkSaveError(err)) {
    return 'Could not reach the server. Please check your internet connection and try again.';
  }
  return msg || 'Could not complete your request. Please try again.';
}
