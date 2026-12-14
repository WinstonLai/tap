import { useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../lib/auth';
import { formatDateTimeSgt, formatDuration } from '../../lib/format';
import CandidateHeader from '../../components/CandidateHeader';
import { Button } from '../../components/ui';

export default function ScheduledGate({ onUnlocked }: { onUnlocked: () => void }) {
  const { candidate, signOut } = useAuth();
  const [remaining, setRemaining] = useState<number | null>(null);
  const onUnlockedRef = useRef(onUnlocked);
  onUnlockedRef.current = onUnlocked;

  useEffect(() => {
    let active = true;
    let unlocked = false;
    const sync = async () => {
      const { data, error } = await supabase.rpc('seconds_until_start');
      if (!active || error || data === null || data === undefined) return;
      const secs = Math.max(0, Number(data));
      if (!Number.isFinite(secs)) return;
      setRemaining(secs);
      if (secs === 0 && !unlocked) {
        unlocked = true;
        onUnlockedRef.current();
      }
    };
    void sync();

    const poll = window.setInterval(() => void sync(), 30_000);
    const tick = window.setInterval(() => {
      setRemaining((r) => {
        if (r === null || r === 0) return r;
        if (r === 1) {
          void sync();
          return 0;
        }
        return r - 1;
      });
    }, 1000);

    return () => {
      active = false;
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
  }, []);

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
          <p className="mt-4 text-xs text-slate-500">
            Access closes: {formatDateTimeSgt(candidate.access_expires_at)}
          </p>
        </div>
      </main>
    </div>
  );
}
