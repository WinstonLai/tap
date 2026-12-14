import { useAuth } from '../../lib/auth';
import { elapsedSeconds, formatDateTimeSgt, formatDuration } from '../../lib/format';
import CandidateHeader from '../../components/CandidateHeader';
import { Button } from '../../components/ui';

export default function SubmittedPage() {
  const { candidate, signOut } = useAuth();
  if (!candidate) return null;

  const elapsed = elapsedSeconds(candidate.started_at, candidate.submitted_at);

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
        <div className="rounded-xl border border-emerald-200 bg-surface p-8 text-center shadow-sm">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-xl text-emerald-700 dark:text-emerald-300">
            ✓
          </div>
          <h1 className="text-2xl font-bold text-slate-800">Assessment Submitted</h1>
          <p className="mt-2 text-sm text-slate-600">
            Thank you, <strong>{candidate.full_name || candidate.email}</strong>. Your responses have been recorded and
            are ready for review by the HPB CDOO Data Engineering team.
          </p>

          <dl className="mt-6 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-4 text-left text-sm">
            <div className="flex justify-between">
              <dt className="text-slate-500">Submitted at</dt>
              <dd className="font-medium">{formatDateTimeSgt(candidate.submitted_at)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Active time</dt>
              <dd className="font-mono font-medium">{formatDuration(candidate.active_seconds)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Elapsed time</dt>
              <dd className="font-mono font-medium">{elapsed !== null ? formatDuration(elapsed) : '—'}</dd>
            </div>
          </dl>

          <Button className="mt-6" variant="secondary" onClick={() => signOut()}>
            Sign out
          </Button>
        </div>
      </main>
    </div>
  );
}
