import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DATA_BUCKET, errorMessage, supabase } from '../../lib/supabase';
import { useAuth } from '../../lib/auth';
import { formatDateTimeSgt, formatDuration } from '../../lib/format';
import { waitForPendingTimerPause } from '../../lib/autosave/timerSync';
import { withCodeEditorGuideline } from '../../lib/candidateInstructions';
import type { Assessment, Question } from '../../lib/types';
import { Alert, Badge, Button, Markdown, Spinner } from '../../components/ui';
import CandidateHeader from '../../components/CandidateHeader';

export default function WelcomePage() {
  const { candidate, refreshCandidate, signOut } = useAuth();
  const navigate = useNavigate();
  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      await waitForPendingTimerPause();
      if (active) void refreshCandidate();
    })();
    return () => {
      active = false;
    };
  }, [refreshCandidate]);

  useEffect(() => {
    if (!candidate) return;
    let active = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const [aRes, qRes] = await Promise.all([
          supabase.from('assessments').select('*').eq('id', candidate.assessment_id).maybeSingle(),
          supabase.from('questions').select('*').eq('assessment_id', candidate.assessment_id).order('sort_order'),
        ]);
        if (!active) return;
        if (aRes.error || qRes.error) setError(await errorMessage(aRes.error ?? qRes.error));
        setAssessment((aRes.data as Assessment | null) ?? null);
        setQuestions((qRes.data ?? []) as Question[]);
      } catch (e) {
        if (active) setError(await errorMessage(e));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [candidate?.id, candidate?.assessment_id]);

  const downloadSampleData = async () => {
    if (!assessment?.sample_data_path) return;
    setDownloading(true);
    setError(null);
    try {
      const { data, error: dlErr } = await supabase.storage
        .from(DATA_BUCKET)
        .createSignedUrl(assessment.sample_data_path, 60, { download: true });
      if (dlErr || !data) {
        setError(`Could not prepare the sample data download: ${await errorMessage(dlErr)}`);
        return;
      }
      const res = await fetch(data.signedUrl);
      if (!res.ok) {
        setError(`Could not download the sample dataset (HTTP ${res.status}). Please try again or contact the hiring team.`);
        return;
      }
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      const filename = assessment.sample_data_path.split('/').pop() || 'sample-data.zip';
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    } catch (e) {
      setError(`Could not download the sample dataset: ${await errorMessage(e)}`);
    } finally {
      setDownloading(false);
    }
  };

  const introMd = useMemo(
    () => (assessment ? withCodeEditorGuideline(assessment.intro_md) : ''),
    [assessment?.intro_md],
  );
  const { totalMarks, sectionsWithMarks } = useMemo(() => {
    const bySection = new Map<string, { title: string; marks: number }>();
    let sum = 0;
    for (const q of questions) {
      const m = Number(q.max_score);
      sum += m;
      const cur = bySection.get(q.section);
      if (cur) cur.marks += m;
      else bySection.set(q.section, { title: q.section_title, marks: m });
    }
    return {
      totalMarks: sum,
      sectionsWithMarks: [...bySection.entries()],
    };
  }, [questions]);

  if (!candidate) return null;
  const started = candidate.status !== 'not_started';

  return (
    <div className="min-h-screen">
      <CandidateHeader
        subtitle={assessment?.cycle_name}
        right={
          <Button variant="secondary" size="sm" className="h-8 whitespace-nowrap" onClick={() => signOut()}>
            Sign out
          </Button>
        }
      />
      <main className="mx-auto grid max-w-6xl gap-6 px-4 py-8 lg:grid-cols-[1fr_340px]">
        <section className="rounded-xl border border-slate-200 bg-surface p-6 shadow-sm">
          {error && <div className="mb-4"><Alert>{error}</Alert></div>}
          {loading ? (
            <Spinner label="Loading assessment instructions…" />
          ) : !assessment ? (
            <div className="py-6 text-sm text-slate-600">
              {error
                ? 'Could not load your assessment instructions. Please reload the page or contact the hiring team.'
                : 'This assessment is not currently available. Please contact the hiring team if you believe this is an error.'}
            </div>
          ) : (
            <>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <Badge tone="emerald">{assessment.cycle_name}</Badge>
                <Badge tone="sky">Healthy 365 Data Engineering</Badge>
              </div>
              <h1 className="mb-4 text-2xl font-bold text-slate-800">{assessment.title}</h1>
              <Markdown md={introMd} />
            </>
          )}
        </section>

        <aside className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-surface p-5 shadow-sm">
            <p className="text-xs font-medium text-slate-500 uppercase">Signed in as</p>
            <p className="mt-1 font-semibold text-slate-800">{candidate.full_name || candidate.email}</p>
            <p className="text-sm text-slate-600">{candidate.email}</p>
            <dl className="mt-4 space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-slate-500">Access until</dt>
                <dd className="font-medium">{formatDateTimeSgt(candidate.access_expires_at)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Active time so far</dt>
                <dd className="font-mono font-medium">{formatDuration(candidate.active_seconds)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Questions</dt>
                <dd className="font-medium">
                  {questions.length} · {totalMarks} marks
                </dd>
              </div>
            </dl>
            <Button className="mt-5 w-full" onClick={() => navigate('/assessment')} disabled={!questions.length}>
              {started ? 'Resume assessment →' : 'Start assessment →'}
            </Button>
            <p className="mt-2.5 text-xs text-slate-500">
              The timer counts only active time on the assessment pages. Total elapsed time from when you first open the
              assessment to submission is also recorded.
            </p>
          </div>

          {assessment?.sample_data_path && (
            <div className="rounded-xl border border-slate-200 bg-surface p-5 shadow-sm">
              <h2 className="font-semibold text-slate-800">Healthy 365 Sample Dataset</h2>
              {assessment.sample_data_files?.length > 0 ? (
                <ul className="mt-2 space-y-1 text-xs text-slate-600">
                  {assessment.sample_data_files.map((f) => (
                    <li key={f.filename} className="flex items-center justify-between gap-2">
                      <code className="font-mono text-emerald-700 dark:text-emerald-300">{f.filename}</code>
                      <span className="text-slate-500">{f.rows.toLocaleString()} rows</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-sm text-slate-600">
                  Download the sample CSV tables and data dictionary for this assessment.
                </p>
              )}
              <Button
                variant="secondary"
                className="mt-3 w-full"
                onClick={downloadSampleData}
                disabled={downloading}
              >
                {downloading ? 'Preparing download…' : '⬇ Download sample data (.zip)'}
              </Button>
            </div>
          )}

          {sectionsWithMarks.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-surface p-5 shadow-sm">
              <h2 className="mb-2 font-semibold text-slate-800">Sections</h2>
              <ul className="space-y-1.5 text-sm">
                {sectionsWithMarks.map(([s, { title, marks }]) => (
                  <li key={s} className="flex justify-between gap-2">
                    <span className="text-slate-700">{title.replace(/^Section \w+: /, `${s}. `)}</span>
                    <span className="shrink-0 text-slate-500">{marks} marks</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </main>
    </div>
  );
}
