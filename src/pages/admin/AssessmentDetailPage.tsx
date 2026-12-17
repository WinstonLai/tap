import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { DATA_BUCKET, errorMessage, supabase } from '../../lib/supabase';
import { normalizeDatabricksEdition, withCodeEditorGuideline } from '../../lib/candidateInstructions';
import type { AnswerKey, Assessment, GenerationLog, Question, RubricItem } from '../../lib/types';
import {
  HEALTHY365_MODULES,
  type GeneratedAssessmentPayload,
} from '../../../supabase/functions/_shared/ai/healthy365Domain';
import { checkRegexSafety, validateGeneratedAssessment } from '../../../supabase/functions/_shared/ai/validator';
import AdminHeader from './AdminHeader';
import { Alert, assessmentStatusTone, Badge, Button, ConfirmModal, Markdown, Modal, Spinner } from '../../components/ui';

export default function AssessmentDetailPage() {
  const { assessmentId } = useParams();
  const navigate = useNavigate();

  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [keys, setKeys] = useState<Record<string, AnswerKey>>({});
  const [genLog, setGenLog] = useState<GenerationLog | null>(null);
  const [candidateCount, setCandidateCount] = useState(0);
  const [activeCandidateCount, setActiveCandidateCount] = useState(0);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Confirmation & prompt modals
  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false);
  const [publishNoDataConfirmOpen, setPublishNoDataConfirmOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [regenQuestionId, setRegenQuestionId] = useState<string | null>(null);
  const [regenInstructions, setRegenInstructions] = useState('');

  // Editable overview fields (for drafts)
  const [editTitle, setEditTitle] = useState('');
  const [editCycle, setEditCycle] = useState('');
  const [editIntro, setEditIntro] = useState('');

  const loadSeqRef = useRef(0);
  const assessmentRef = useRef<Assessment | null>(null);
  assessmentRef.current = assessment;
  const questionsRef = useRef<Question[]>([]);
  questionsRef.current = questions;

  const loadAll = useCallback(async () => {
    if (!assessmentId) return;
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const nowIso = new Date().toISOString();
      const [aRes, qRes, kRes, logRes, cRes, activeCRes] = await Promise.all([
        supabase.from('assessments').select('*').eq('id', assessmentId).maybeSingle(),
        supabase.from('questions').select('*').eq('assessment_id', assessmentId).order('sort_order'),
        supabase.from('answer_key').select('*').eq('assessment_id', assessmentId),
        supabase
          .from('assessment_generation_logs')
          .select('*')
          .eq('assessment_id', assessmentId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase.from('candidates').select('id', { count: 'exact', head: true }).eq('assessment_id', assessmentId),
        supabase
          .from('candidates')
          .select('id', { count: 'exact', head: true })
          .eq('assessment_id', assessmentId)
          .eq('is_active', true)
          .neq('status', 'submitted')
          .gt('access_expires_at', nowIso),
      ]);
      if (seq !== loadSeqRef.current) return;
      if (aRes.error || !aRes.data) throw aRes.error ?? new Error('Assessment variation not found');
      if (qRes.error || kRes.error || logRes.error || cRes.error || activeCRes.error) {
        throw qRes.error ?? kRes.error ?? logRes.error ?? cRes.error ?? activeCRes.error;
      }
      const a = aRes.data as Assessment;
      setAssessment(a);
      setEditTitle(a.title);
      setEditCycle(a.cycle_name);
      setEditIntro(normalizeDatabricksEdition(a.intro_md));
      setQuestions((qRes.data ?? []) as Question[]);
      setKeys(Object.fromEntries(((kRes.data ?? []) as AnswerKey[]).map((k) => [k.question_id, k])));
      setGenLog((logRes.data as GenerationLog | null) ?? null);
      setCandidateCount(cRes.count ?? 0);
      setActiveCandidateCount(activeCRes.count ?? 0);
    } catch (e) {
      if (seq === loadSeqRef.current) setError(await errorMessage(e));
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [assessmentId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Live client-side rubric & self-check validation (validates persisted DB fields for publish accuracy)
  const validation = useMemo(() => {
    if (!assessment) return null;
    const sections = Object.fromEntries(questions.map((q) => [q.section, q.section_title]));
    const payload: GeneratedAssessmentPayload = {
      assessment_info: { title: assessment.title, intro_md: assessment.intro_md },
      sections,
      questions: questions.map((q) => ({
        id: q.id,
        section: q.section,
        title: q.title,
        answer_type: q.answer_type,
        max_score: Number(q.max_score),
        prompt_md: q.prompt_md,
        model_answer_md: keys[q.id]?.model_answer_md ?? '',
        rubric: keys[q.id]?.rubric ?? [],
      })),
      dataset_spec: {
        user_count: 250,
        days: 28,
        start_date: '2026-10-01',
        modules: assessment.domain_modules?.length ? assessment.domain_modules : ['heart_rate_mvpa'],
        anomalies: [],
      },
    };
    return validateGeneratedAssessment(payload);
  }, [assessment, questions, keys]);

  const handleSaveOverview = async () => {
    if (!assessment) return;
    setBusyAction('save-overview');
    setError(null);
    try {
      const normalizedIntro = normalizeDatabricksEdition(editIntro);
      const { data, error: updErr } = await supabase
        .from('assessments')
        .update({
          title: editTitle.trim(),
          cycle_name: editCycle.trim(),
          intro_md: normalizedIntro,
          total_marks: validation?.totalMarks ?? assessment.total_marks,
        })
        .eq('id', assessment.id)
        .select()
        .single();
      if (updErr) {
        setError(await errorMessage(updErr));
        return;
      }
      setEditIntro(normalizedIntro);
      setAssessment(data as Assessment);
      setNotice('Overview saved.');
    } catch (e) {
      setError(await errorMessage(e));
    } finally {
      setBusyAction(null);
    }
  };

  const handleStatusChange = async (
    nextStatus: Assessment['status'],
    options?: { allowMissingSampleData?: boolean },
  ) => {
    if (!assessment) return;
    const isRestoringFromArchive = assessment.status === 'archived' && nextStatus === 'published';
    if (nextStatus === 'published') {
      if (assessment.status === 'draft') {
        const hasUnsavedOverview =
          editTitle.trim() !== assessment.title ||
          editCycle.trim() !== assessment.cycle_name ||
          editIntro !== normalizeDatabricksEdition(assessment.intro_md);
        if (hasUnsavedOverview) {
          setError('Please save your overview changes before publishing.');
          return;
        }
        if (validation && !validation.valid) {
          setError('Resolve all validation errors (marks=100, rubric sums, self-check >= 85%) before publishing.');
          return;
        }
        if (
          !options?.allowMissingSampleData &&
          !assessment.sample_data_path &&
          (assessment.domain_modules?.length ?? 0) > 0
        ) {
          setModalError(null);
          setPublishNoDataConfirmOpen(true);
          return;
        }
      } else if (isRestoringFromArchive) {
        if (questions.length === 0 || (validation && validation.totalMarks <= 0)) {
          setError('Cannot restore an assessment with zero questions or zero marks.');
          return;
        }
      }
    }
    if (nextStatus === 'draft' && candidateCount > 0) {
      setError('Cannot return a variation with assigned candidates back to draft. Clone it instead.');
      return;
    }
    setBusyAction(nextStatus);
    setError(null);
    setModalError(null);
    try {
      const normalizedDbIntro = normalizeDatabricksEdition(assessment.intro_md);
      const { data, error: updErr } = await supabase
        .from('assessments')
        .update({
          status: nextStatus,
          ...(validation && validation.totalMarks > 0 ? { total_marks: validation.totalMarks } : {}),
          ...(normalizedDbIntro !== assessment.intro_md ? { intro_md: normalizedDbIntro } : {}),
        })
        .eq('id', assessment.id)
        .select()
        .single();
      if (updErr) {
        const msg = await errorMessage(updErr);
        setError(msg);
        setModalError(msg);
        return;
      }
      setAssessment(data as Assessment);
      setArchiveConfirmOpen(false);
      setPublishNoDataConfirmOpen(false);
      setNotice(
        isRestoringFromArchive && validation && !validation.valid
          ? `Assessment restored to "published" (note: ${validation.errors.length} validation warning(s) remain).`
          : `Assessment status updated to "${nextStatus}".`,
      );
    } catch (e) {
      const msg = await errorMessage(e);
      setError(msg);
      setModalError(msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!assessment || candidateCount > 0) return;
    setBusyAction('delete');
    setError(null);
    setModalError(null);
    try {
      const pathToRemove = assessment.sample_data_path;
      let canDeleteStorage = false;
      if (pathToRemove) {
        const { data: others, error: sharedErr } = await supabase
          .from('assessments')
          .select('id')
          .eq('sample_data_path', pathToRemove)
          .neq('id', assessment.id)
          .limit(1);
        // Only delete storage object if the shared-reference check succeeded and found 0 other owners
        canDeleteStorage = !sharedErr && !others?.length;
      }

      const { error: delErr } = await supabase.from('assessments').delete().eq('id', assessment.id);
      if (delErr) {
        const msg = await errorMessage(delErr);
        setError(msg);
        setModalError(msg);
        return;
      }
      // Clean up unshared Storage ZIP to avoid orphaned free-tier storage objects
      if (pathToRemove && canDeleteStorage) {
        await supabase.storage.from(DATA_BUCKET).remove([pathToRemove]).catch(() => undefined);
      }
      setDeleteConfirmOpen(false);
      navigate('/admin/assessments');
    } catch (e) {
      const msg = await errorMessage(e);
      setError(msg);
      setModalError(msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadZip = async () => {
    if (!assessment?.sample_data_path) return;
    try {
      const { data, error: dlErr } = await supabase.storage
        .from(DATA_BUCKET)
        .createSignedUrl(assessment.sample_data_path, 600, { download: true });
      if (dlErr || !data) {
        setError(await errorMessage(dlErr));
        return;
      }
      window.location.assign(data.signedUrl);
    } catch (e) {
      setError(await errorMessage(e));
    }
  };

  const handleRegenerateData = async () => {
    if (!assessment) return;
    setBusyAction('regen-data');
    setError(null);
    try {
      const newSeed = Math.floor(1000 + Math.random() * 8999);
      const { error: fnErr } = await supabase.functions.invoke('ai-generate-assessment', {
        body: { action: 'regenerate_data', assessmentId: assessment.id, seed: newSeed },
      });
      if (fnErr) {
        setError(await errorMessage(fnErr));
        return;
      }
      setNotice(`Regenerated Healthy 365 sample CSVs & ZIP with seed #${newSeed}.`);
      await loadAll();
    } catch (e) {
      setError(await errorMessage(e));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveQuestion = useCallback(
    async (
      q: Question,
      patch: { title: string; prompt_md: string; max_score: number; model_answer_md: string; rubric: RubricItem[] },
    ) => {
      const currentAssessment = assessmentRef.current;
      if (!currentAssessment) return;
      setBusyAction(`save-${q.id}`);
      setError(null);
      try {
        const [qRes, kRes] = await Promise.all([
          supabase
            .from('questions')
            .update({ title: patch.title, prompt_md: patch.prompt_md, max_score: patch.max_score })
            .eq('assessment_id', currentAssessment.id)
            .eq('id', q.id)
            .select()
            .single(),
          supabase
            .from('answer_key')
            .upsert({
              assessment_id: currentAssessment.id,
              question_id: q.id,
              model_answer_md: patch.model_answer_md,
              rubric: patch.rubric,
            })
            .select()
            .single(),
        ]);
        // Sync whichever side succeeded so UI matches DB even on partial failure
        if (qRes.data) {
          const updatedQ = qRes.data as Question;
          setQuestions((prev) => prev.map((x) => (x.id === q.id ? updatedQ : x)));
        }
        if (kRes.data) {
          setKeys((prev) => ({ ...prev, [q.id]: kRes.data as AnswerKey }));
        }
        if (qRes.error || kRes.error) {
          setError(await errorMessage(qRes.error ?? kRes.error));
          return;
        }

        // Keep assessments.total_marks in sync after editing question max_score
        const nextTotal =
          Math.round(
            questionsRef.current.reduce(
              (sum, item) => sum + (item.id === q.id ? Number(patch.max_score) : Number(item.max_score)),
              0,
            ) * 100,
          ) / 100;
        if (nextTotal > 0 && nextTotal !== Number(currentAssessment.total_marks)) {
          const { data: aUpd, error: aUpdErr } = await supabase
            .from('assessments')
            .update({ total_marks: nextTotal })
            .eq('id', currentAssessment.id)
            .select()
            .single();
          if (aUpdErr) {
            setError(`Saved ${q.id}, but could not sync total marks: ${await errorMessage(aUpdErr)}`);
            return;
          }
          if (aUpd) setAssessment(aUpd as Assessment);
        }

        setNotice(`Saved ${q.id}.`);
      } catch (e) {
        setError(await errorMessage(e));
      } finally {
        setBusyAction(null);
      }
    },
    [],
  );

  const openRegenerateQuestionModal = useCallback((qId: string) => {
    setRegenQuestionId(qId);
    setRegenInstructions('');
    setModalError(null);
  }, []);

  const handleConfirmRegenerateQuestion = async () => {
    if (!assessment || !regenQuestionId) return;
    const qId = regenQuestionId;
    const instructions = regenInstructions.trim();
    setBusyAction(`regen-${qId}`);
    setError(null);
    setModalError(null);
    try {
      const { data, error: fnErr } = await supabase.functions.invoke('ai-generate-assessment', {
        body: {
          action: 'regenerate_question',
          assessmentId: assessment.id,
          questionId: qId,
          ...(instructions ? { instructions } : {}),
        },
      });
      if (fnErr || !data?.question) {
        const msg = await errorMessage(fnErr ?? data?.error);
        setError(msg);
        setModalError(msg);
        return;
      }
      setQuestions((prev) => prev.map((x) => (x.id === qId ? (data.question as Question) : x)));
      setKeys((prev) => ({ ...prev, [qId]: data.answerKey as AnswerKey }));
      setRegenQuestionId(null);
      setRegenInstructions('');
      setNotice(`AI regenerated ${qId}.`);
    } catch (e) {
      const msg = await errorMessage(e);
      setError(msg);
      setModalError(msg);
    } finally {
      setBusyAction(null);
    }
  };

  const publishedIntroMd = useMemo(
    () => (assessment ? withCodeEditorGuideline(assessment.intro_md) : ''),
    [assessment?.intro_md],
  );

  if (loading) {
    return (
      <div className="min-h-screen">
        <AdminHeader />
        <div className="mx-auto max-w-6xl p-8">
          <Spinner label="Loading variation…" />
        </div>
      </div>
    );
  }

  if (!assessment) {
    return (
      <div className="min-h-screen">
        <AdminHeader />
        <div className="mx-auto max-w-4xl p-8">
          <Alert tone="rose">{error ?? 'Variation not found.'}</Alert>
        </div>
      </div>
    );
  }

  const isDraft = assessment.status === 'draft';

  return (
    <div className="min-h-screen">
      <AdminHeader />
      <main className="mx-auto max-w-7xl px-4 py-6">
        <div className="mb-4">
          <Link to="/admin/assessments" className="text-sm font-medium text-emerald-700 dark:text-emerald-400 hover:underline">
            ← Back to Assessments &amp; AI Studio
          </Link>
        </div>

        {error && <div className="mb-4"><Alert tone="rose">{error}</Alert></div>}
        {notice && <div className="mb-4"><Alert tone="emerald">{notice}</Alert></div>}

        {/* Top header card */}
        <div className="mb-6 flex flex-wrap items-start justify-between gap-4 rounded-xl border border-slate-200 bg-surface p-5 shadow-sm">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={assessmentStatusTone(assessment.status)}>
                {assessment.status}
              </Badge>
              <Badge tone="indigo">{assessment.cycle_name}</Badge>
              {(assessment.domain_modules ?? []).map((m) => (
                <Badge key={m} tone="sky">
                  {HEALTHY365_MODULES[m]?.shortLabel ?? m}
                </Badge>
              ))}
            </div>
            <h1 className="mt-2 text-2xl font-bold text-slate-800">{assessment.title}</h1>
            <p className="mt-1 text-xs text-slate-500">
              Slug: <code>{assessment.slug}</code> · Assigned candidates: <strong>{candidateCount}</strong>
              {genLog && (
                <>
                  {' '}
                  · Generated via <strong>{genLog.provider}</strong> ({genLog.model}, seed #{genLog.seed})
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isDraft && (
              <Button
                onClick={() => void handleStatusChange('published')}
                disabled={Boolean(busyAction) || !validation?.valid}
                title={validation?.valid ? 'Publish so candidates can be assigned' : 'Fix validation errors first'}
              >
                {busyAction === 'published' ? 'Publishing…' : 'Publish variation'}
              </Button>
            )}
            {assessment.status === 'published' && (
              <Button
                variant="secondary"
                onClick={() => {
                  setModalError(null);
                  setArchiveConfirmOpen(true);
                }}
                disabled={Boolean(busyAction)}
              >
                Archive
              </Button>
            )}
            {assessment.status === 'archived' && (
              <>
                <Button
                  variant="secondary"
                  onClick={() => void handleStatusChange('published')}
                  disabled={Boolean(busyAction)}
                >
                  Restore to Published
                </Button>
                {candidateCount === 0 && (
                  <Button
                    variant="secondary"
                    onClick={() => void handleStatusChange('draft')}
                    disabled={Boolean(busyAction)}
                    title="Move back to draft so questions and rubrics can be edited"
                  >
                    Return to Draft
                  </Button>
                )}
              </>
            )}
            {candidateCount === 0 && (
              <Button
                variant="danger"
                size="sm"
                onClick={() => {
                  setModalError(null);
                  setDeleteConfirmOpen(true);
                }}
                disabled={Boolean(busyAction)}
              >
                Delete
              </Button>
            )}
          </div>
        </div>

        {/* Validation & Sample Data grid */}
        <div className="mb-6 grid gap-6 lg:grid-cols-2">
          {/* Validation & Self-Check */}
          <section className="rounded-xl border border-slate-200 bg-surface p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-slate-800">Rubric Validation &amp; Model Self-Check</h2>
              {validation && (
                <Badge tone={validation.valid ? 'emerald' : 'rose'}>
                  {validation.valid ? 'Ready to publish' : `${validation.errors.length} issue(s)`}
                </Badge>
              )}
            </div>
            {validation && (
              <div className="mt-3 space-y-3 text-xs">
                <div className="flex flex-wrap gap-4 text-slate-600">
                  <span>Questions: <strong>{validation.questionCount}</strong></span>
                  <span>
                    Total marks:{' '}
                    <strong
                      className={
                        validation.totalMarks === 100
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-700 dark:text-rose-400'
                      }
                    >
                      {validation.totalMarks} / 100
                    </strong>
                  </span>
                </div>
                {validation.errors.length > 0 && (
                  <Alert tone="rose">
                    <ul className="list-disc pl-4 space-y-1">
                      {validation.errors.slice(0, 8).map((e, i) => (
                        <li key={i}>{e}</li>
                      ))}
                    </ul>
                  </Alert>
                )}
                <div className="max-h-52 overflow-y-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500">
                      <tr>
                        <th className="px-2.5 py-1.5">Q</th>
                        <th className="px-2.5 py-1.5">Rubric / Max</th>
                        <th className="px-2.5 py-1.5">Model Score</th>
                        <th className="px-2.5 py-1.5">Off-Topic</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 font-mono">
                      {validation.selfChecks.map((sc) => (
                        <tr key={sc.questionId}>
                          <td className="px-2.5 py-1.5 font-semibold">{sc.questionId}</td>
                          <td className="px-2.5 py-1.5">
                            {sc.rubricSum}/{sc.maxScore}
                          </td>
                          <td
                            className={`px-2.5 py-1.5 font-medium ${
                              sc.modelPct >= 85
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-rose-700 dark:text-rose-400'
                            }`}
                          >
                            {sc.modelPct}%
                          </td>
                          <td
                            className={`px-2.5 py-1.5 font-medium ${
                              sc.offTopicPct <= 20
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-rose-700 dark:text-rose-400'
                            }`}
                          >
                            {sc.offTopicPct}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>

          {/* Sample Dataset & Admin Ground-Truth Anomalies */}
          <section className="rounded-xl border border-slate-200 bg-surface p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold text-slate-800">Healthy 365 Sample Data &amp; Ground Truth</h2>
              <div className="flex gap-2">
                {isDraft && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={handleRegenerateData}
                    disabled={busyAction === 'regen-data'}
                  >
                    {busyAction === 'regen-data' ? 'Synthesizing…' : '🎲 Regenerate CSVs'}
                  </Button>
                )}
                {assessment.sample_data_path && (
                  <Button size="sm" variant="secondary" onClick={handleDownloadZip}>
                    ⬇ Download ZIP
                  </Button>
                )}
              </div>
            </div>

            <div className="mt-3 space-y-3 text-xs">
              {!assessment.sample_data_path && (
                <Alert tone="amber">
                  No sample dataset ZIP is attached yet (cloned drafts clear the source ZIP to protect live
                  variations).{' '}
                  {isDraft
                    ? 'Click “🎲 Regenerate CSVs” above to synthesize a fresh dataset before publishing.'
                    : 'Candidates assigned to this variation will not see a sample data download.'}
                </Alert>
              )}
              <div>
                <p className="mb-1.5 font-medium text-slate-600">Packaged CSV Tables (visible to candidates):</p>
                {(assessment.sample_data_files ?? []).length > 0 ? (
                  <ul className="space-y-1 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                    {(assessment.sample_data_files ?? []).map((f) => (
                      <li key={f.filename} className="flex justify-between gap-2">
                        <code className="font-mono text-emerald-700 dark:text-emerald-300">{f.filename}</code>
                        <span className="text-slate-500">{f.rows.toLocaleString()} rows</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 p-2.5 text-slate-500">
                    No packaged CSV files yet.
                  </p>
                )}
              </div>

              {genLog?.anomaly_manifest && genLog.anomaly_manifest.length > 0 && (
                <div>
                  <p className="mb-1.5 font-medium text-amber-800 dark:text-amber-300">
                    Planted Data-Quality Anomalies (Admin-Only Ground Truth):
                  </p>
                  <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-lg border border-amber-200 bg-amber-50/50 p-2.5">
                    {genLog.anomaly_manifest.map((a) => (
                      <div key={`${a.table}-${a.code}`} className="border-b border-amber-200/60 pb-1.5 last:border-0 last:pb-0">
                        <div className="flex items-center justify-between font-semibold text-slate-800">
                          <span>
                            <code>{a.table}</code> · {a.code}
                          </span>
                          <Badge tone="amber">{a.injectedCount} rows</Badge>
                        </div>
                        <p className="text-slate-600">{a.description}</p>
                        {a.sampleIds?.length > 0 && (
                          <p className="font-mono text-[11px] text-slate-500">
                            Samples: {a.sampleIds.join(', ')}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>

        {/* Assessment Overview Editor */}
        <section className="mb-6 rounded-xl border border-slate-200 bg-surface p-5 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold text-slate-800">Candidate Welcome &amp; Instructions</h2>
            {isDraft && (
              <Button size="sm" onClick={handleSaveOverview} disabled={busyAction === 'save-overview'}>
                {busyAction === 'save-overview' ? 'Saving…' : 'Save overview'}
              </Button>
            )}
          </div>
          {isDraft ? (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-600">Title</label>
                  <input
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">Cycle Name</label>
                  <input
                    value={editCycle}
                    onChange={(e) => setEditCycle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-3 py-1.5 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">Intro Markdown</label>
                <textarea
                  rows={5}
                  value={editIntro}
                  onChange={(e) => setEditIntro(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-surface p-3 font-mono text-xs"
                />
              </div>
            </div>
          ) : (
            <Markdown md={publishedIntroMd} />
          )}
        </section>

        {/* Questions & Answer Keys */}
        <section className="space-y-4">
          <h2 className="text-lg font-semibold text-slate-800">
            Questions, Model Answers &amp; Keyword Rubrics ({questions.length})
          </h2>
          {questions.map((q) => (
            <QuestionEditorCard
              key={q.id}
              question={q}
              answerKey={keys[q.id]}
              isDraft={isDraft}
              busy={Boolean(busyAction)}
              savingThis={busyAction === `save-${q.id}` || busyAction === `regen-${q.id}`}
              onSave={handleSaveQuestion}
              onRegenerate={openRegenerateQuestionModal}
            />
          ))}
        </section>
      </main>

      {/* Archive confirmation modal */}
      <ConfirmModal
        open={archiveConfirmOpen}
        title="Archive Published Variation?"
        confirmLabel="Archive variation"
        confirmVariant="danger"
        busy={busyAction === 'archived'}
        onConfirm={() => void handleStatusChange('archived')}
        onCancel={() => {
          setModalError(null);
          setArchiveConfirmOpen(false);
        }}
      >
        {modalError && <Alert tone="rose">{modalError}</Alert>}
        <p className="text-sm text-slate-600">
          Archiving <strong>{assessment.title}</strong> immediately locks out any assigned candidates who have not yet
          submitted (you can restore it to Published at any time).
        </p>
        <Alert tone={activeCandidateCount > 0 ? 'rose' : 'amber'}>
          Assigned candidates: <strong>{candidateCount}</strong> · Active unsubmitted candidates in window:{' '}
          <strong>{activeCandidateCount}</strong>
        </Alert>
      </ConfirmModal>

      {/* Soft-block modal when publishing without sample data */}
      <ConfirmModal
        open={publishNoDataConfirmOpen}
        title="Publish Without Sample Data?"
        confirmLabel="Publish without sample data"
        confirmVariant="secondary"
        busy={busyAction === 'published'}
        onConfirm={() => void handleStatusChange('published', { allowMissingSampleData: true })}
        onCancel={() => {
          setModalError(null);
          setPublishNoDataConfirmOpen(false);
        }}
      >
        {modalError && <Alert tone="rose">{modalError}</Alert>}
        <Alert tone="amber">
          This variation has Healthy 365 domain modules configured but <strong>no sample data ZIP</strong> attached
          (cloned drafts clear the source ZIP automatically).
        </Alert>
        <p className="text-sm text-slate-600">
          Recommended: cancel and click <strong>🎲 Regenerate CSVs</strong> in the Sample Data panel first, or confirm
          below if this variation intentionally has no downloadable dataset.
        </p>
      </ConfirmModal>

      {/* Delete variation confirmation modal */}
      <ConfirmModal
        open={deleteConfirmOpen}
        title="Delete Variation Permanently?"
        message={`Delete "${assessment.title}" permanently along with its questions, answer keys, and unshared sample data ZIP? This cannot be undone.`}
        confirmLabel="Delete permanently"
        confirmVariant="danger"
        busy={busyAction === 'delete'}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => {
          setModalError(null);
          setDeleteConfirmOpen(false);
        }}
      >
        {modalError && <Alert tone="rose">{modalError}</Alert>}
      </ConfirmModal>

      {/* Regenerate question instructions modal */}
      <Modal
        open={Boolean(regenQuestionId)}
        title={`Regenerate Question ${regenQuestionId ?? ''} with AI`}
        onClose={() => {
          if (!busyAction) {
            setModalError(null);
            setRegenQuestionId(null);
          }
        }}
        maxWidth="max-w-lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleConfirmRegenerateQuestion();
          }}
          className="space-y-4"
        >
          {modalError && <Alert tone="rose">{modalError}</Alert>}
          <p className="text-sm text-slate-600">
            Optionally provide instructions to steer the regenerated prompt, model answer, and keyword rubric for{' '}
            <strong>{regenQuestionId}</strong> (leave blank for a fresh equivalent variation).
          </p>
          <div>
            <label htmlFor="regen-instructions" className="block text-xs font-medium text-slate-700">
              Optional regeneration instructions
            </label>
            <textarea
              id="regen-instructions"
              rows={4}
              data-autofocus=""
              value={regenInstructions}
              onChange={(e) => setRegenInstructions(e.target.value)}
              placeholder="e.g. Focus on late-arriving tracker syncs and deduplication window functions"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-surface p-2.5 text-sm text-slate-800"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setRegenQuestionId(null)}
              disabled={Boolean(busyAction)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={Boolean(busyAction)}>
              {busyAction ? 'Regenerating…' : `Regenerate ${regenQuestionId ?? ''}`}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

const QuestionEditorCard = memo(function QuestionEditorCard({
  question,
  answerKey,
  isDraft,
  busy,
  savingThis,
  onSave,
  onRegenerate,
}: {
  question: Question;
  answerKey?: AnswerKey;
  isDraft: boolean;
  busy: boolean;
  savingThis: boolean;
  onSave: (
    q: Question,
    patch: {
      title: string;
      prompt_md: string;
      max_score: number;
      model_answer_md: string;
      rubric: RubricItem[];
    },
  ) => Promise<void>;
  onRegenerate: (questionId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(question.title);
  const [maxScore, setMaxScore] = useState(Number(question.max_score));
  const [promptMd, setPromptMd] = useState(question.prompt_md);
  const [modelMd, setModelMd] = useState(answerKey?.model_answer_md ?? '');
  const [rubricText, setRubricText] = useState(() => JSON.stringify(answerKey?.rubric ?? [], null, 2));
  const [jsonErr, setJsonErr] = useState<string | null>(null);

  useEffect(() => {
    setTitle(question.title);
    setMaxScore(Number(question.max_score));
    setPromptMd(question.prompt_md);
    setModelMd(answerKey?.model_answer_md ?? '');
    setRubricText(JSON.stringify(answerKey?.rubric ?? [], null, 2));
  }, [question, answerKey]);

  const submitSave = () => {
    try {
      const trimmedTitle = title.trim();
      const trimmedPrompt = promptMd.trim();
      if (!trimmedTitle) throw new Error('Question title cannot be empty');
      if (!trimmedPrompt) throw new Error('Question prompt cannot be empty');
      if (!Number.isFinite(maxScore) || maxScore <= 0) {
        throw new Error('Max score must be a positive number');
      }
      const parsed = JSON.parse(rubricText) as unknown;
      if (!Array.isArray(parsed) || parsed.length === 0) {
        throw new Error('Rubric must be a non-empty JSON array');
      }
      const normalized: RubricItem[] = parsed.map((raw, idx) => {
        if (!raw || typeof raw !== 'object') throw new Error(`Rubric item #${idx + 1} must be an object`);
        const r = raw as Record<string, unknown>;
        const label = typeof r.label === 'string' ? r.label.trim() : '';
        if (!label) throw new Error(`Rubric item #${idx + 1} is missing a label`);
        const points = Number(r.points);
        if (!Number.isFinite(points) || points <= 0) {
          throw new Error(`Rubric item "${label}" must have positive numeric points`);
        }
        if (!Array.isArray(r.patterns) || r.patterns.length === 0) {
          throw new Error(`Rubric item "${label}" must have at least one regex pattern`);
        }
        const patterns = r.patterns.map((p) => {
          if (typeof p !== 'string') throw new Error(`Rubric item "${label}" contains a non-string pattern`);
          const safeErr = checkRegexSafety(p);
          if (safeErr) throw new Error(`Rubric item "${label}": unsafe regex "${p}" (${safeErr})`);
          return p;
        });
        const match = r.match === 'all' ? 'all' : 'any';
        const source =
          r.source === 'text' || r.source === 'code' || r.source === 'diagram' || r.source === 'any'
            ? r.source
            : 'any';
        return {
          id: typeof r.id === 'string' && r.id.trim() ? r.id.trim() : `${question.id}-${idx + 1}`,
          label,
          points,
          patterns,
          match,
          source,
        };
      });
      setJsonErr(null);
      void onSave(question, {
        title: trimmedTitle,
        prompt_md: trimmedPrompt,
        max_score: maxScore,
        model_answer_md: modelMd,
        rubric: normalized,
      });
    } catch (e) {
      setJsonErr(e instanceof Error ? e.message : 'Invalid JSON');
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-surface shadow-sm">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left hover:bg-slate-50/70"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm font-bold text-emerald-700 dark:text-emerald-300">{question.id}</span>
          <span className="font-medium text-slate-800">{question.title}</span>
          <Badge tone="slate">{question.answer_type}</Badge>
          <Badge tone="indigo">{question.max_score} marks</Badge>
        </div>
        <span className="text-xs text-slate-500">{open ? '▲ Hide' : '▼ Inspect / edit'}</span>
      </button>

      {open && (
        <div className="space-y-4 border-t border-slate-200 p-5">
          {jsonErr && <Alert tone="rose">Rubric JSON error: {jsonErr}</Alert>}

          {isDraft ? (
            <>
              <div className="grid gap-3 sm:grid-cols-[1fr_120px]">
                <div>
                  <label className="block text-xs font-medium text-slate-600">Title</label>
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">Max Score</label>
                  <input
                    type="number"
                    value={maxScore}
                    onChange={(e) => setMaxScore(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-3 py-1.5 font-mono text-sm"
                  />
                </div>
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-600">Prompt (Markdown)</label>
                  <textarea
                    rows={8}
                    value={promptMd}
                    onChange={(e) => setPromptMd(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-surface p-2.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">Model Answer (Markdown, Admin-Only)</label>
                  <textarea
                    rows={8}
                    value={modelMd}
                    onChange={(e) => setModelMd(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-surface p-2.5 font-mono text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600">Keyword Rubric (JSON array)</label>
                <textarea
                  rows={6}
                  value={rubricText}
                  onChange={(e) => setRubricText(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-surface p-2.5 font-mono text-xs"
                />
              </div>

              <div className="flex justify-end gap-2">
                <Button size="sm" variant="secondary" onClick={() => onRegenerate(question.id)} disabled={busy}>
                  ✨ Regenerate with AI
                </Button>
                <Button size="sm" onClick={submitSave} disabled={busy}>
                  {savingThis ? 'Saving…' : 'Save question'}
                </Button>
              </div>
            </>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              <div>
                <p className="mb-1 text-xs font-semibold uppercase text-slate-500">Prompt</p>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <Markdown md={question.prompt_md} />
                </div>
              </div>
              <div>
                <p className="mb-1 text-xs font-semibold uppercase text-slate-500">Model Answer (Admin-Only)</p>
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3">
                  <Markdown md={answerKey?.model_answer_md ?? '*None*'} />
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
});
