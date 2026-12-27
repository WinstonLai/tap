import { useEffect, useState, type MutableRefObject } from 'react';
import { supabase } from '../../../lib/supabase';

/**
 * Lightweight cross-device check when returning to this tab: detects if another device/session
 * saved newer answers while this tab was away.
 */
export function useRemoteConflictCheck(
  canEdit: boolean,
  loading: boolean,
  candidateId: string | undefined,
  serverUpdatedAtRef: MutableRefObject<Record<string, string | null>>,
  hasUnsavedChanges: () => boolean,
) {
  const [remoteConflictDetected, setRemoteConflictDetected] = useState(false);

  useEffect(() => {
    if (!canEdit || loading || !candidateId) return;
    let checking = false;
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible' || checking || hasUnsavedChanges()) return;
      checking = true;
      void (async () => {
        try {
          const { data, error: checkErr } = await supabase
            .from('answers')
            .select('question_id, updated_at')
            .eq('candidate_id', candidateId);
          if (checkErr || !Array.isArray(data)) return;
          for (const row of data as Array<{ question_id: string; updated_at: string | null }>) {
            if (!row.updated_at) continue;
            const known = serverUpdatedAtRef.current[row.question_id];
            if (!known) {
              setRemoteConflictDetected(true);
              return;
            }
            const srvMs = Date.parse(row.updated_at);
            const knownMs = Date.parse(known);
            if (Number.isFinite(srvMs) && Number.isFinite(knownMs) && srvMs > knownMs + 500) {
              setRemoteConflictDetected(true);
              return;
            }
          }
        } catch {
          // Best-effort check; ignore transient offline errors
        } finally {
          checking = false;
        }
      })();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [canEdit, loading, candidateId, hasUnsavedChanges, serverUpdatedAtRef]);

  return { remoteConflictDetected, setRemoteConflictDetected };
}
