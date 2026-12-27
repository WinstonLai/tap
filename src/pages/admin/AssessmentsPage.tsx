import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { HEALTHY365_MODULES, slugify } from '../../../supabase/functions/_shared/ai/healthy365Domain';
import AdminHeader from '../../components/AdminHeader';
import { Alert, assessmentStatusTone, Badge, Button, Spinner } from '../../components/ui';
import { normalizeDatabricksEdition } from '../../lib/candidateInstructions';
import { formatDateTime } from '../../lib/format';
import { fetchAllRows } from '../../lib/paginate';
import { errorMessage, supabase } from '../../lib/supabase';
import type { AnswerKey, Assessment, Candidate, Question } from '../../lib/types';
import AiVariationWizardModal, { type AiStatusInfo } from './components/AiVariationWizardModal';

export default function AssessmentsPage() {
  const navigate = useNavigate();

  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [candidateCounts, setCandidateCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [aiStatus, setAiStatus] = useState<AiStatusInfo | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [cloningId, setCloningId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [aRows, cRows] = await Promise.all([
        fetchAllRows<Assessment>((from, to) =>
          supabase
            .from('assessments')
            .select('*')
            .order('created_at', { ascending: false })
            .order('id', { ascending: true })
            .range(from, to),
        ),
        fetchAllRows<Pick<Candidate, 'id' | 'assessment_id'>>((from, to) =>
          supabase.from('candidates').select('id,assessment_id').order('id').range(from, to),
        ),
      ]);
      setAssessments(aRows);
      const counts: Record<string, number> = {};
      for (const c of cRows) counts[c.assessment_id] = (counts[c.assessment_id] ?? 0) + 1;
      setCandidateCounts(counts);
    } catch (e) {
      setError(await errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
    supabase.functions
      .invoke('ai-generate-assessment', { body: { action: 'status' } })
      .then(({ data }) => {
        if (data?.configuredProviders) {
          setAiStatus(data as AiStatusInfo);
        }
      })
      .catch(() => undefined);
  }, [loadData]);

  const handleClone = async (source: Assessment) => {
    setCloningId(source.id);
    setError(null);
    let createdId: string | null = null;
    try {
      const [{ data: qs, error: qFetchErr }, { data: ks, error: kFetchErr }] = await Promise.all([
        supabase.from('questions').select('*').eq('assessment_id', source.id).order('sort_order'),
        supabase.from('answer_key').select('*').eq('assessment_id', source.id),
      ]);
      if (qFetchErr || kFetchErr) throw qFetchErr ?? kFetchErr;

      const suffix = Date.now().toString(36).slice(-4);
      const newSlug = `${slugify(source.slug).slice(0, 48)}-copy-${suffix}`;
      // Do NOT copy sample_data_path verbatim: sharing a Storage path lets draft regeneration overwrite a live variation's ZIP.
      const { data: created, error: aErr } = await supabase
        .from('assessments')
        .insert({
          slug: newSlug,
          cycle_name: `${source.cycle_name} (Copy)`,
          title: `${source.title} (Draft Copy)`,
          intro_md: normalizeDatabricksEdition(source.intro_md),
          domain_modules: source.domain_modules,
          sample_data_path: null,
          sample_data_files: [],
          status: 'draft',
          total_marks: source.total_marks,
        })
        .select()
        .single();
      if (aErr || !created) throw aErr ?? new Error('Clone failed');
      createdId = created.id;

      const qRows = ((qs ?? []) as Question[]).map((q) => ({
        assessment_id: created.id,
        id: q.id,
        section: q.section,
        section_title: q.section_title,
        sort_order: q.sort_order,
        title: q.title,
        prompt_md: q.prompt_md,
        answer_type: q.answer_type,
        max_score: q.max_score,
      }));
      if (qRows.length) {
        const { error: qInsErr } = await supabase.from('questions').insert(qRows);
        if (qInsErr) throw qInsErr;
      }

      const kRows = ((ks ?? []) as AnswerKey[]).map((k) => ({
        assessment_id: created.id,
        question_id: k.question_id,
        model_answer_md: k.model_answer_md,
        rubric: k.rubric,
      }));
      if (kRows.length) {
        const { error: kInsErr } = await supabase.from('answer_key').insert(kRows);
        if (kInsErr) throw kInsErr;
      }

      navigate(`/admin/assessments/${created.id}`);
    } catch (e) {
      if (createdId) {
        try {
          await supabase.from('assessments').delete().eq('id', createdId);
        } catch {
          // Best-effort rollback: never mask the primary clone error
        }
      }
      setError(await errorMessage(e));
    } finally {
      setCloningId(null);
    }
  };

  return (
    <div className="min-h-screen">
      <AdminHeader />
      <main className="mx-auto max-w-7xl px-4 py-6">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-800">Assessments &amp; Healthy 365 AI Studio</h1>
            <p className="mt-1 text-sm text-slate-500">
              Generate fresh Healthy 365 assessment variations, model answers, rubrics, and realistic sample CSV
              datasets for each recruitment cycle.
            </p>
          </div>
          <Button onClick={() => setWizardOpen(true)}>✨ Generate Healthy 365 Variation with AI</Button>
        </div>

        {error && <div className="mb-4"><Alert tone="rose">{error}</Alert></div>}

        {loading ? (
          <Spinner label="Loading assessment variations…" />
        ) : assessments.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-surface p-12 text-center">
            <h2 className="text-lg font-semibold text-slate-800">No assessment variations yet</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-slate-500">
              Use the AI Studio to generate your first Healthy 365 Data Engineering assessment (13 questions, 100 marks,
              model answers, keyword rubrics, and realistic sample CSVs) or seed one via <code>npm run ai:generate</code>.
            </p>
            <Button className="mt-5" onClick={() => setWizardOpen(true)}>
              ✨ Generate first variation with AI
            </Button>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {assessments.map((a) => (
              <div
                key={a.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-surface p-5 shadow-sm transition hover:border-emerald-300"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge tone={assessmentStatusTone(a.status)}>{a.status}</Badge>
                      <span className="text-xs font-medium text-emerald-700 dark:text-emerald-300">{a.cycle_name}</span>
                    </div>
                    <span className="font-mono text-xs text-slate-500">{a.total_marks} marks</span>
                  </div>

                  <h2 className="mt-2 text-lg font-semibold text-slate-800">{a.title}</h2>

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {(a.domain_modules ?? []).map((m) => (
                      <Badge key={m} tone="sky">
                        {HEALTHY365_MODULES[m]?.shortLabel ?? m}
                      </Badge>
                    ))}
                  </div>

                  <dl className="mt-4 grid grid-cols-3 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                    <div>
                      <dt className="text-slate-500">Candidates</dt>
                      <dd className="mt-0.5 font-mono font-semibold text-slate-800">{candidateCounts[a.id] ?? 0}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Sample CSVs</dt>
                      <dd className="mt-0.5 font-mono font-semibold text-slate-800">
                        {a.sample_data_files?.length ?? 0} files
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Updated</dt>
                      <dd className="mt-0.5 text-slate-700">{formatDateTime(a.updated_at)}</dd>
                    </div>
                  </dl>
                </div>

                <div className="mt-4 flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleClone(a)}
                    disabled={cloningId === a.id}
                  >
                    {cloningId === a.id ? 'Cloning…' : 'Clone for next batch'}
                  </Button>
                  <Button size="sm" onClick={() => navigate(`/admin/assessments/${a.id}`)}>
                    Inspect &amp; manage →
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      <AiVariationWizardModal
        open={wizardOpen}
        aiStatus={aiStatus}
        onClose={() => setWizardOpen(false)}
        onGenerated={(created) => {
          setWizardOpen(false);
          navigate(`/admin/assessments/${created.id}`);
        }}
      />
    </div>
  );
}
