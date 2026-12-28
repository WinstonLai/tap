import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../supabase';
import type { Answer, AnswerPatch } from '../types';
import { safeStorage } from '../safeStorage';
import { measurePatchBytes, validatePatchLimits } from './answerLimits';
import { describeSaveError, isPermanentSaveError } from './saveErrors';
import { createEmptyAnswer, shouldApplyRecovered, type LocalPendingEntry } from './answerRecovery';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error' | 'permanent_error';

export type AutosaveChannel = 'main' | 'code' | 'rich_text' | 'diagram';

const ALL_CHANNELS: readonly AutosaveChannel[] = ['main', 'code', 'rich_text', 'diagram'];

function isAutosaveChannel(value: unknown): value is AutosaveChannel {
  return value === 'main' || value === 'code' || value === 'rich_text' || value === 'diagram';
}

interface PendingItem {
  questionId: string;
  channel: AutosaveChannel;
  patch: AnswerPatch;
  editedAt: number;
  baseServerUpdatedAt?: string | null;
}

export interface PermanentErrorEntry {
  queueKey: string;
  questionId: string;
  channel: AutosaveChannel;
  message: string;
}

export interface FlushResult {
  ok: boolean;
  hasPermanentError: boolean;
  failedKeys: string[];
}

export interface AutosaveSizeContext {
  getAnswers: () => Record<string, Answer>;
  getServerRowBytes?: (questionId: string) => number | undefined;
}

const RETRY_BASE_MS = 3_000;
const RETRY_MAX_MS = 30_000;

function legacyStorageKey(candidateId: string, assessmentId: string) {
  return `h365_pending_${candidateId}_${assessmentId}`;
}

function entryStoragePrefix(candidateId: string, assessmentId: string) {
  return `h365_pending_${candidateId}_${assessmentId}__`;
}

function entryStorageKey(candidateId: string, assessmentId: string, queueKey: string) {
  return `${entryStoragePrefix(candidateId, assessmentId)}${queueKey}`;
}

export function useAutosave(
  candidateId: string | undefined,
  assessmentId: string | undefined,
  canEdit: boolean,
  onServerSaved?: (questionId: string, updatedAt: string, savedPatch: AnswerPatch) => void,
  sizeContext?: AutosaveSizeContext,
) {
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [transientErrorText, setTransientErrorText] = useState<string | null>(null);
  const [permanentErrors, setPermanentErrors] = useState<Record<string, string>>({});
  const [localBackupWarning, setLocalBackupWarning] = useState(false);
  const permanentErrorsRef = useRef<Record<string, string>>({});
  const permanentFailedItemsRef = useRef<Map<string, PendingItem>>(new Map());
  const storageQuotaFailedKeysRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  const canEditRef = useRef(canEdit);
  canEditRef.current = canEdit;
  const onServerSavedRef = useRef(onServerSaved);
  onServerSavedRef.current = onServerSaved;
  const sizeContextRef = useRef(sizeContext);
  sizeContextRef.current = sizeContext;

  // Separate queues per channel ('code', 'rich_text', 'diagram', plus legacy 'main') so an oversized
  // diagram or code block never blocks sibling fields on the same question from saving.
  const pendingRef = useRef<Map<string, PendingItem>>(new Map());
  const timersRef = useRef<Map<string, number>>(new Map());
  const retryTimersRef = useRef<Map<string, number>>(new Map());
  const retryAttemptsRef = useRef<Map<string, number>>(new Map());
  // Serialize in-flight requests per queueKey so older requests cannot overwrite newer DB writes
  const inFlightByKeyRef = useRef<Map<string, { item: PendingItem; promise: Promise<boolean> }>>(new Map());

  const syncQuotaWarning = useCallback(() => {
    if (mountedRef.current) {
      setLocalBackupWarning(storageQuotaFailedKeysRef.current.size > 0);
    }
  }, []);

  /** Persists a single `${questionId}:${channel}` entry to its own localStorage key so one oversized diagram
   *  cannot cause QuotaExceededError across other questions or wipe another tab's entries. */
  const persistEntry = useCallback(
    (queueKey: string) => {
      if (!candidateId || !assessmentId) return;
      const key = entryStorageKey(candidateId, assessmentId, queueKey);
      const sources: PendingItem[] = [];
      const perm = permanentFailedItemsRef.current.get(queueKey);
      if (perm) sources.push(perm);
      const flight = inFlightByKeyRef.current.get(queueKey);
      if (flight) sources.push(flight.item);
      const pend = pendingRef.current.get(queueKey);
      if (pend) sources.push(pend);

      if (sources.length === 0) {
        safeStorage.removeItem(key);
        storageQuotaFailedKeysRef.current.delete(queueKey);
        syncQuotaWarning();
        return;
      }

      let mergedPatch: AnswerPatch = {};
      let mergedEditedAt = 0;
      let mergedBase: string | null | undefined;
      for (const entry of sources) {
        mergedPatch = { ...mergedPatch, ...entry.patch };
        mergedEditedAt = Math.max(mergedEditedAt, entry.editedAt);
        if (entry.baseServerUpdatedAt !== undefined) mergedBase = entry.baseServerUpdatedAt;
      }
      const first = sources[0];
      const payload: LocalPendingEntry<AnswerPatch> = {
        questionId: first.questionId,
        channel: first.channel,
        patch: mergedPatch,
        editedAt: mergedEditedAt,
        baseServerUpdatedAt: mergedBase,
      };
      const ok = safeStorage.setItem(key, JSON.stringify(payload));
      if (ok) {
        storageQuotaFailedKeysRef.current.delete(queueKey);
      } else {
        storageQuotaFailedKeysRef.current.add(queueKey);
      }
      syncQuotaWarning();
    },
    [candidateId, assessmentId, syncQuotaWarning],
  );

  /** When one channel (e.g. `Q1:rich_text`) saves and advances `answers.updated_at`, advance sibling channels'
   *  `baseServerUpdatedAt` if they still have unsynced local edits so reload recovery never discards them. */
  const advanceSiblingBaseTimestamp = useCallback(
    (questionId: string, savedChannel: AutosaveChannel, updatedAt: string) => {
      for (const siblingChannel of ALL_CHANNELS) {
        if (siblingChannel === savedChannel) continue;
        const siblingKey = `${questionId}:${siblingChannel}`;
        let touched = false;
        const perm = permanentFailedItemsRef.current.get(siblingKey);
        if (perm) {
          perm.baseServerUpdatedAt = updatedAt;
          touched = true;
        }
        const flight = inFlightByKeyRef.current.get(siblingKey);
        if (flight) {
          flight.item.baseServerUpdatedAt = updatedAt;
          touched = true;
        }
        const pend = pendingRef.current.get(siblingKey);
        if (pend) {
          pend.baseServerUpdatedAt = updatedAt;
          touched = true;
        }
        if (touched) {
          persistEntry(siblingKey);
        }
      }
    },
    [persistEntry],
  );

  const setPermanentError = useCallback((queueKey: string, msg: string | null) => {
    if (msg === null) {
      if (!(queueKey in permanentErrorsRef.current)) return;
      const next = { ...permanentErrorsRef.current };
      delete next[queueKey];
      permanentErrorsRef.current = next;
      if (mountedRef.current) setPermanentErrors(next);
    } else {
      const next = { ...permanentErrorsRef.current, [queueKey]: msg };
      permanentErrorsRef.current = next;
      if (mountedRef.current) setPermanentErrors(next);
    }
  }, []);

  const clearRetryTimer = useCallback((queueKey: string) => {
    const rt = retryTimersRef.current.get(queueKey);
    if (rt) {
      window.clearTimeout(rt);
      retryTimersRef.current.delete(queueKey);
    }
  }, []);

  // Cancel pending debounce/retry timers if editing is revoked mid-session (e.g. expiry or archive)
  useEffect(() => {
    if (!canEdit) {
      for (const t of timersRef.current.values()) window.clearTimeout(t);
      timersRef.current.clear();
      for (const t of retryTimersRef.current.values()) window.clearTimeout(t);
      retryTimersRef.current.clear();
    }
  }, [canEdit]);

  const syncIdleStatus = useCallback(() => {
    if (!mountedRef.current) return;
    if (Object.keys(permanentErrorsRef.current).length > 0) {
      setStatus('permanent_error');
      return;
    }
    if (inFlightByKeyRef.current.size > 0) {
      setStatus('saving');
      return;
    }
    if (retryAttemptsRef.current.size > 0) {
      setStatus('error');
      return;
    }
    if (pendingRef.current.size === 0) {
      setTransientErrorText(null);
      setStatus('saved');
    }
  }, []);

  const flushKey = useCallback(
    async (queueKey: string): Promise<boolean> => {
      if (!candidateId || !assessmentId || !canEditRef.current) return false;

      // If this exact key already has a request in flight, wait for it and then await any chained
      // follow-up flight or flush any remaining pending edits.
      const existingFlight = inFlightByKeyRef.current.get(queueKey);
      if (existingFlight) {
        const prevOk = await existingFlight.promise;
        const nextFlight = inFlightByKeyRef.current.get(queueKey);
        if (nextFlight && nextFlight !== existingFlight) {
          return flushKey(queueKey);
        }
        if (pendingRef.current.has(queueKey) && !(queueKey in permanentErrorsRef.current)) {
          return flushKey(queueKey);
        }
        return prevOk && !pendingRef.current.has(queueKey) && !(queueKey in permanentErrorsRef.current);
      }

      clearRetryTimer(queueKey);
      const item = pendingRef.current.get(queueKey);
      if (!item) {
        return !(queueKey in permanentErrorsRef.current);
      }
      pendingRef.current.delete(queueKey);

      // Client-side pre-flight size validation matching 003_answer_limits_and_integrity_triggers.sql so oversized
      // answers fail immediately without doomed uploads or gateway-timeout oscillation.
      const ctx = sizeContextRef.current;
      const sizeErr = validatePatchLimits(
        item.questionId,
        item.patch,
        ctx?.getAnswers(),
        ctx?.getServerRowBytes?.(item.questionId),
      );
      if (sizeErr) {
        retryAttemptsRef.current.delete(queueKey);
        permanentFailedItemsRef.current.set(queueKey, item);
        setPermanentError(queueKey, sizeErr);
        persistEntry(queueKey);
        syncIdleStatus();
        return false;
      }

      const payloadBytes = measurePatchBytes(item.patch);
      if (mountedRef.current) setStatus('saving');

      const promise = (async (): Promise<boolean> => {
        let error: unknown = null;
        let savedUpdatedAt: string | null = null;
        try {
          const query = supabase.from('answers').upsert(
            {
              candidate_id: candidateId,
              assessment_id: assessmentId,
              question_id: item.questionId,
              ...item.patch,
            },
            { onConflict: 'candidate_id,question_id' },
          );
          const res =
            query && typeof (query as { select?: unknown }).select === 'function'
              ? await (
                  query as unknown as {
                    select: (cols: string) => {
                      maybeSingle: () => Promise<{ data?: { updated_at?: string } | null; error: unknown }>;
                    };
                  }
                )
                  .select('updated_at')
                  .maybeSingle()
              : await (query as unknown as PromiseLike<{ data?: { updated_at?: string } | null; error: unknown }>);
          error = res.error;
          if (!error && typeof res.data?.updated_at === 'string') {
            savedUpdatedAt = res.data.updated_at;
          }
        } catch (thrown) {
          error = thrown;
        }

        if (error) {
          if (isPermanentSaveError(error)) {
            // If a newer edit arrived while this failing request was in flight (e.g. candidate shrank an
            // oversized diagram), do NOT latch a permanent error that would block flushing the newer edit.
            const newerPending = pendingRef.current.get(queueKey);
            if (!newerPending || newerPending.editedAt <= item.editedAt) {
              const msg = describeSaveError(error, { payloadBytes });
              retryAttemptsRef.current.delete(queueKey);
              permanentFailedItemsRef.current.set(queueKey, item);
              setPermanentError(queueKey, msg);
              if (mountedRef.current) setStatus('permanent_error');
            }
          } else {
            // Re-queue transient failure without overwriting newer edits that arrived while in flight
            const cur = pendingRef.current.get(queueKey);
            pendingRef.current.set(queueKey, {
              ...item,
              patch: { ...item.patch, ...(cur?.patch ?? {}) },
              editedAt: Math.max(item.editedAt, cur?.editedAt ?? 0),
            });
            const attempt = (retryAttemptsRef.current.get(queueKey) ?? 0) + 1;
            retryAttemptsRef.current.set(queueKey, attempt);
            if (mountedRef.current) {
              setTransientErrorText(describeSaveError(error, { payloadBytes }));
              setStatus('error');
            }

            // Schedule exponential backoff retry while mounted, editable & online
            if (mountedRef.current && canEditRef.current && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
              const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (attempt - 1));
              clearRetryTimer(queueKey);
              retryTimersRef.current.set(
                queueKey,
                window.setTimeout(() => {
                  retryTimersRef.current.delete(queueKey);
                  void flushKey(queueKey);
                }, delay),
              );
            }
          }
          return false;
        }

        retryAttemptsRef.current.delete(queueKey);
        permanentFailedItemsRef.current.delete(queueKey);
        setPermanentError(queueKey, null);
        if (savedUpdatedAt) {
          onServerSavedRef.current?.(item.questionId, savedUpdatedAt, item.patch);
          advanceSiblingBaseTimestamp(item.questionId, item.channel, savedUpdatedAt);
        }
        return true;
      })();

      inFlightByKeyRef.current.set(queueKey, { item, promise });
      persistEntry(queueKey);

      let ok = false;
      try {
        ok = await promise;
      } finally {
        inFlightByKeyRef.current.delete(queueKey);
        persistEntry(queueKey);
        syncIdleStatus();
      }

      // If newer edits arrived for this queueKey while the request was in flight, flush them immediately
      // (even if the older in-flight attempt failed permanently, e.g. candidate shrank a diagram).
      if (pendingRef.current.has(queueKey) && !(queueKey in permanentErrorsRef.current) && (ok || !retryAttemptsRef.current.has(queueKey))) {
        const debounceTimer = timersRef.current.get(queueKey);
        if (debounceTimer) {
          window.clearTimeout(debounceTimer);
          timersRef.current.delete(queueKey);
        }
        return flushKey(queueKey);
      }

      return ok;
    },
    [advanceSiblingBaseTimestamp, candidateId, assessmentId, clearRetryTimer, persistEntry, setPermanentError, syncIdleStatus],
  );

  const enqueue = useCallback(
    (
      questionId: string,
      patch: AnswerPatch,
      channel: AutosaveChannel = 'main',
      debounceMs = 800,
      baseServerUpdatedAt?: string | null,
    ) => {
      const queueKey = `${questionId}:${channel}`;
      const existing = pendingRef.current.get(queueKey);
      // Preserve any previously permanently-failed fields on the same channel (e.g. oversized `code`
      // when toggling `code_language`) so sibling field updates can never silently discard unsaved edits.
      const prevFailed = permanentFailedItemsRef.current.get(queueKey);
      const nextEntry: PendingItem = {
        questionId,
        channel,
        patch: { ...(prevFailed?.patch ?? {}), ...(existing?.patch ?? {}), ...patch },
        editedAt: Date.now(),
        baseServerUpdatedAt:
          baseServerUpdatedAt !== undefined
            ? baseServerUpdatedAt
            : (existing?.baseServerUpdatedAt ?? prevFailed?.baseServerUpdatedAt),
      };
      pendingRef.current.set(queueKey, nextEntry);

      // Always mirror to localStorage (even if canEdit just flipped false during archive/expiry unmount)
      persistEntry(queueKey);

      if (!canEditRef.current) return;

      // Clear permanent error & backoff for this channel on new edit so user can shrink & retry
      clearRetryTimer(queueKey);
      retryAttemptsRef.current.delete(queueKey);
      permanentFailedItemsRef.current.delete(queueKey);
      setPermanentError(queueKey, null);
      persistEntry(queueKey);

      const prevTimer = timersRef.current.get(queueKey);
      if (prevTimer) window.clearTimeout(prevTimer);
      timersRef.current.set(
        queueKey,
        window.setTimeout(() => {
          timersRef.current.delete(queueKey);
          void flushKey(queueKey);
        }, debounceMs),
      );
    },
    [clearRetryTimer, flushKey, persistEntry, setPermanentError],
  );

  const flushAll = useCallback(async (): Promise<FlushResult> => {
    for (const [key, t] of timersRef.current.entries()) {
      window.clearTimeout(t);
      timersRef.current.delete(key);
    }
    for (const [key, t] of retryTimersRef.current.entries()) {
      window.clearTimeout(t);
      retryTimersRef.current.delete(key);
    }

    const failedKeys = new Set<string>();
    const allKeys = new Set<string>([...pendingRef.current.keys(), ...inFlightByKeyRef.current.keys()]);
    await Promise.all(
      [...allKeys].map(async (k) => {
        const ok = await flushKey(k);
        if (!ok) failedKeys.add(k);
      }),
    );

    // Include any key still pending or in permanent error state
    for (const k of pendingRef.current.keys()) failedKeys.add(k);
    for (const k of Object.keys(permanentErrorsRef.current)) failedKeys.add(k);

    const hasPermanent = Object.keys(permanentErrorsRef.current).length > 0;
    return {
      ok: failedKeys.size === 0 && !hasPermanent,
      hasPermanentError: hasPermanent,
      failedKeys: [...failedKeys],
    };
  }, [flushKey]);

  /** Recovers unsynced localStorage edits newer than server rows (reads per-channel keys + legacy single key). */
  const recoverLocalEdits = useCallback(
    (serverAnswers: Record<string, Answer>): { merged: Record<string, Answer>; recoveredCount: number } => {
      if (!candidateId || !assessmentId) return { merged: serverAnswers, recoveredCount: 0 };

      const entries: Array<{ storageKey: string | null; rawKey: string; entry: LocalPendingEntry<AnswerPatch> }> = [];
      const prefix = entryStoragePrefix(candidateId, assessmentId);
      for (const k of safeStorage.keysWithPrefix(prefix)) {
        const raw = safeStorage.getItem(k);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as LocalPendingEntry<AnswerPatch>;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            entries.push({ storageKey: k, rawKey: k.slice(prefix.length), entry: parsed });
          } else {
            safeStorage.removeItem(k);
          }
        } catch {
          safeStorage.removeItem(k);
        }
      }

      // Migrate any legacy single-key backup seamlessly
      const legKey = legacyStorageKey(candidateId, assessmentId);
      const legRaw = safeStorage.getItem(legKey);
      if (legRaw) {
        try {
          const parsed = JSON.parse(legRaw) as Record<string, LocalPendingEntry<AnswerPatch>>;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            for (const [rawKey, entry] of Object.entries(parsed)) {
              if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
                entries.push({ storageKey: null, rawKey, entry });
              }
            }
          }
        } catch {
          // corrupt legacy entry — cleared below
        }
        safeStorage.removeItem(legKey);
      }

      if (entries.length === 0) return { merged: serverAnswers, recoveredCount: 0 };

      const merged = { ...serverAnswers };
      let recoveredCount = 0;
      for (const { storageKey: sk, rawKey, entry } of entries) {
        const colonIdx = rawKey.lastIndexOf(':');
        const suffix = colonIdx > 0 ? rawKey.slice(colonIdx + 1) : '';
        const keyHasChannel = isAutosaveChannel(suffix);
        const qid = entry.questionId ?? (keyHasChannel ? rawKey.slice(0, colonIdx) : rawKey);
        const channel: AutosaveChannel = isAutosaveChannel(entry.channel)
          ? entry.channel
          : keyHasChannel
            ? suffix
            : 'main';
        const srv = serverAnswers[qid];
        if (shouldApplyRecovered(entry.editedAt, srv?.updated_at, entry.baseServerUpdatedAt)) {
          recoveredCount += 1;
          const base: Answer =
            merged[qid] ?? srv ?? createEmptyAnswer(candidateId, assessmentId, qid, new Date(entry.editedAt).toISOString());
          merged[qid] = { ...base, ...entry.patch };
          enqueue(qid, entry.patch, channel, 200, srv?.updated_at ?? null);
        } else if (sk) {
          safeStorage.removeItem(sk);
        }
      }

      return { merged, recoveredCount };
    },
    [candidateId, assessmentId, enqueue],
  );

  const flushAllRef = useRef(flushAll);
  flushAllRef.current = flushAll;

  useEffect(() => {
    const onOnline = () => {
      void flushAll();
    };
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('online', onOnline);
    };
  }, [flushAll]);

  // On unmount (e.g. browser Back navigation), kick off a best-effort flush of any queued edits
  // while leaving localStorage intact until the server confirms.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const t of timersRef.current.values()) window.clearTimeout(t);
      timersRef.current.clear();
      for (const t of retryTimersRef.current.values()) window.clearTimeout(t);
      retryTimersRef.current.clear();
      if (canEditRef.current && pendingRef.current.size > 0) {
        void flushAllRef.current();
      }
    };
  }, []);

  const permanentErrorEntries = useMemo<PermanentErrorEntry[]>(() => {
    return Object.entries(permanentErrors).map(([queueKey, message]) => {
      const colonIdx = queueKey.lastIndexOf(':');
      const suffix = colonIdx > 0 ? queueKey.slice(colonIdx + 1) : '';
      const channel: AutosaveChannel = isAutosaveChannel(suffix) ? suffix : 'main';
      const questionId = colonIdx > 0 ? queueKey.slice(0, colonIdx) : queueKey;
      return { queueKey, questionId, channel, message };
    });
  }, [permanentErrors]);

  const hasPermanentError = permanentErrorEntries.length > 0;
  const errorText = permanentErrorEntries[0]?.message ?? transientErrorText;
  const hasUnsavedChanges = useCallback(
    () =>
      pendingRef.current.size > 0 ||
      inFlightByKeyRef.current.size > 0 ||
      Object.keys(permanentErrorsRef.current).length > 0,
    [],
  );

  return {
    status: hasPermanentError ? ('permanent_error' as const) : status,
    errorText,
    hasPermanentError,
    permanentErrors,
    permanentErrorEntries,
    localBackupWarning,
    hasUnsavedChanges,
    enqueue,
    flushAll,
    recoverLocalEdits,
  };
}
