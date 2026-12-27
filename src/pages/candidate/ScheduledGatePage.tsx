import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, supabase } from '../../lib/supabase';
import { useAuth } from '../../lib/auth';
import { formatDateTimeSgt, formatDuration } from '../../lib/format';
import CandidateHeader from '../../components/CandidateHeader';
import { Alert, Button } from '../../components/ui';

export default function ScheduledGatePage({ onUnlocked }: { onUnlocked: () => void }) {
  const { candidate, signOut } = useAuth();
  const [remaining, setRemaining] = useState<number | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const onUnlockedRef = useRef(onUnlocked);
  onUnlockedRef.current = onUnlocked;
  const activeRef = useRef(true);
  const unlockedRef = useRef(false);

  const sync = useCallback(async () => {
    setChecking(true);
    try {
      const { data, error } = await supabase.rpc('seconds_until_start');
      if (!activeRef.current) return;
      if (error || data === null || data === undefined) {
        const msg = error ? await errorMessage(error) : 'Unexpected response from server clock.';
        if (activeRef.current) {
          setSyncError(msg || 'Could not reach the server to verify the start time.');
        }
        return;
      }
      const secs = Math.max(0, Number(data));
      if (!Number.isFinite(secs)) {
        if (activeRef.current) {
          setSyncError('Received an invalid server countdown value. Please try again.');
        }
        return;
      }
      setSyncError(null);
      setRemaining(secs);
      if (secs === 0 && !unlockedRef.current) {
        unlockedRef.current = true;
        onUnlockedRef.current();
      }
    } catch (err) {
      if (activeRef.current) {
        setSyncError((await errorMessage(err)) || 'Network error while checking the server clock.');
      }
    } finally {
      if (activeRef.current) setChecking(false);
    }
  }, []);

  useEffect(() => {
    activeRef.current = true;
    unlockedRef.current = false;
    void sync();

    const poll = window.setInterval(() => void sync(), 30_000);
    const tick = window.setInterval(() => {
      setRemaining((r) => {
        if (r === null || r <= 0) return r;
        return r - 1;
      });
    }, 1000);
    const onOnline = () => void sync();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void sync();
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      activeRef.current = false;
      window.clearInterval(poll);
      window.clearInterval(tick);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [sync]);

  // Trigger a fresh server-clock check cleanly in an effect (never inside a state updater) when local countdown hits 0
  useEffect(() => {
    if (remaining === 0 && !unlockedRef.current) {
      void sync();
    }
  }, [remaining, sync]);

  if (!candidate) return null;

  return (
    <div className="min-h-screen">
      <CandidateHeader
        right={
          <Button variant="secondary" size="sm" className="h-8 whitespace-nowrap" onClick={() => signOut()}>
            Sign out
          </Button>
        }
      />
      <main className="mx-auto max-w-xl px-4 py-16">
        <div className="rounded-xl border border-slate-200 bg-surface p-8 text-center shadow-sm">
          <p className="text-xs font-semibold tracking-wider text-emerald-700 dark:text-emerald-400 uppercase">
            Scheduled Assessment
          </p>
          <h1 className="mt-2 text-2xl font-bold text-slate-800">Your assessment has not opened yet</h1>
          <p className="mt-3 text-sm text-slate-600">
            Access opens at <strong>{formatDateTimeSgt(candidate.access_starts_at)}</strong>. This page will unlock
            automatically based on the server clock.
          </p>
          <div className="mt-6 rounded-lg border border-slate-200 bg-slate-50 py-4">
            <p className="text-xs text-slate-500">Time remaining</p>
            <p className="mt-1 font-mono text-2xl font-bold text-slate-800">
              {remaining === null ? 'Checking…' : formatDuration(remaining)}
            </p>
          </div>
          {syncError && (
            <div className="mt-4 text-left">
              <Alert tone="amber">
                Could not verify the server clock ({syncError}). Retrying automatically, or check again now.
              </Alert>
            </div>
          )}
          {(syncError || remaining === 0) && (
            <div className="mt-4 flex justify-center">
              <Button variant="secondary" size="sm" onClick={() => void sync()} disabled={checking}>
                {checking ? 'Checking…' : 'Check again'}
              </Button>
            </div>
          )}
          <p className="mt-4 text-xs text-slate-500">
            Access closes: {formatDateTimeSgt(candidate.access_expires_at)}
          </p>
        </div>
      </main>
    </div>
  );
}
