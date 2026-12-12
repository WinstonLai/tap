import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';
import type { Answer, AnswerPatch } from './types';
import { safeStorage } from './safeStorage';
import { describeSaveError, isPermanentSaveError } from './saveErrors';
import { shouldApplyRecovered, type LocalPendingEntry } from './recovery';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error' | 'permanent_error';

type Channel = 'main' | 'diagram';

function storageKey(candidateId: string, assessmentId: string) {
  return `h365_pending_${candidateId}_${assessmentId}`;
}

export function useAutosave(
  candidateId: string | undefined,
  assessmentId: string | undefined,
  canEdit: boolean,
) {
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [permanentErrors, setPermanentErrors] = useState<Record<string, string>>({});

  // Separate queues for 'main' (text/code) and 'diagram' so an oversized diagram never blocks text saves
  const pendingRef = useRef<Map<string, { questionId: string; channel: Channel; patch: AnswerPatch; editedAt: number }>>(new Map());
  const timersRef = useRef<Map<string, number>>(new Map());
  const inFlightRef = useRef<Set<Promise<void>>>(new Set());

  const persistLocal = useCallback(() => {
    if (!candidateId || !assessmentId) return;
    const obj: Record<string, LocalPendingEntry<AnswerPatch>> = {};
    for (const entry of pendingRef.current.values()) {
      const existing = obj[entry.questionId];
      obj[entry.questionId] = {
        patch: { ...(existing?.patch ?? {}), ...entry.patch },
        editedAt: Math.max(existing?.editedAt ?? 0, entry.editedAt),
      };
    }
    if (Object.keys(obj).length === 0) {
      safeStorage.removeItem(storageKey(candidateId, assessmentId));
    } else {
      safeStorage.setItem(storageKey(candidateId, assessmentId), JSON.stringify(obj));
    }
  }, [candidateId, assessmentId]);

  const flushKey = useCallback(
    async (queueKey: string) => {
      if (!candidateId || !assessmentId || !canEdit) return;
      const item = pendingRef.current.get(queueKey);
      if (!item) return;
      pendingRef.current.delete(queueKey);

      setStatus('saving');
      const p = (async () => {
        const { error } = await supabase.from('answers').upsert(
          {
            candidate_id: candidateId,
            assessment_id: assessmentId,
            question_id: item.questionId,
            ...item.patch,
          },
          { onConflict: 'candidate_id,question_id' },
        );

        if (error) {
          if (isPermanentSaveError(error)) {
            const msg = describeSaveError(error);
            setPermanentErrors((prev) => ({ ...prev, [queueKey]: msg }));
            setErrorText(msg);
            setStatus('permanent_error');
          } else {
            // Re-queue transient failure
            const cur = pendingRef.current.get(queueKey);
            pendingRef.current.set(queueKey, {
              ...item,
              patch: { ...item.patch, ...(cur?.patch ?? {}) },
              editedAt: Math.max(item.editedAt, cur?.editedAt ?? 0),
            });
            persistLocal();
            setErrorText(describeSaveError(error));
            setStatus('error');
          }
          return;
        }

        // Succeeded — clear any permanent error for this channel
        setPermanentErrors((prev) => {
          if (!(queueKey in prev)) return prev;
          const next = { ...prev };
          delete next[queueKey];
          return next;
        });
        persistLocal();
        setStatus((cur) => (cur === 'permanent_error' ? cur : 'saved'));
        setErrorText(null);
      })();

      inFlightRef.current.add(p);
      try {
        await p;
      } finally {
        inFlightRef.current.delete(p);
      }
    },
    [candidateId, assessmentId, canEdit, persistLocal],
  );

  const enqueue = useCallback(
    (questionId: string, patch: AnswerPatch, channel: Channel = 'main', debounceMs = 800) => {
      if (!canEdit) return;
      const queueKey = `${questionId}:${channel}`;
      const existing = pendingRef.current.get(queueKey);
      pendingRef.current.set(queueKey, {
        questionId,
        channel,
        patch: { ...(existing?.patch ?? {}), ...patch },
        editedAt: Date.now(),
      });
      persistLocal();

      // Clear permanent error for this channel on new edit so user can shrink & retry
      setPermanentErrors((prev) => {
        if (!(queueKey in prev)) return prev;
        const next = { ...prev };
        delete next[queueKey];
        return next;
      });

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
    [canEdit, flushKey, persistLocal],
  );

  const flushAll = useCallback(async () => {
    for (const [key, t] of timersRef.current.entries()) {
      window.clearTimeout(t);
      timersRef.current.delete(key);
    }
    const keys = [...pendingRef.current.keys()];
    await Promise.all(keys.map((k) => flushKey(k)));
    await Promise.all([...inFlightRef.current]);
  }, [flushKey]);

  /** Recovers unsynced localStorage edits newer than server rows. */
  const recoverLocalEdits = useCallback(
    (serverAnswers: Record<string, Answer>): { merged: Record<string, Answer>; recoveredCount: number } => {
      if (!candidateId || !assessmentId) return { merged: serverAnswers, recoveredCount: 0 };
      const raw = safeStorage.getItem(storageKey(candidateId, assessmentId));
      if (!raw) return { merged: serverAnswers, recoveredCount: 0 };
      try {
        const parsed = JSON.parse(raw) as Record<string, LocalPendingEntry<AnswerPatch>>;
        const merged = { ...serverAnswers };
        let recoveredCount = 0;
        for (const [qid, entry] of Object.entries(parsed)) {
          const srv = serverAnswers[qid];
          if (shouldApplyRecovered(entry.editedAt, srv?.updated_at)) {
            recoveredCount += 1;
            const base: Answer = srv ?? {
              candidate_id: candidateId,
              assessment_id: assessmentId,
              question_id: qid,
              rich_text_json: null,
              rich_text_html: null,
              rich_text_plain: null,
              code: null,
              code_language: 'sql',
              diagram_scene: null,
              diagram_png: null,
              updated_at: new Date(entry.editedAt).toISOString(),
            };
            merged[qid] = { ...base, ...entry.patch };
            enqueue(qid, entry.patch, 'main', 200);
          }
        }
        if (recoveredCount === 0) {
          safeStorage.removeItem(storageKey(candidateId, assessmentId));
        }
        return { merged, recoveredCount };
      } catch {
        safeStorage.removeItem(storageKey(candidateId, assessmentId));
        return { merged: serverAnswers, recoveredCount: 0 };
      }
    },
    [candidateId, assessmentId, enqueue],
  );

  useEffect(() => {
    const onOnline = () => {
      void flushAll();
    };
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('online', onOnline);
      for (const t of timersRef.current.values()) window.clearTimeout(t);
    };
  }, [flushAll]);

  const hasPermanentError = Object.keys(permanentErrors).length > 0;

  return {
    status: hasPermanentError ? ('permanent_error' as const) : status,
    errorText,
    hasPermanentError,
    permanentErrors,
    enqueue,
    flushAll,
    recoverLocalEdits,
  };
}
