import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { validateGeneratedAssessment } from '../../../supabase/functions/_shared/ai/assessmentValidator';
import {
  HEALTHY365_MODULES,
  randomVariationSeed,
  type GeneratedAssessmentPayload,
} from '../../../supabase/functions/_shared/ai/healthy365Domain';
import AdminHeader from '../../components/AdminHeader';
import {
  Alert,
  assessmentStatusTone,
  Badge,
  Button,
  ConfirmModal,
  Markdown,
  Modal,
  Spinner,
} from '../../components/ui';
import { normalizeDatabricksEdition, withCodeEditorGuideline } from '../../lib/candidateInstructions';
import { DATA_BUCKET, errorMessage, supabase } from '../../lib/supabase';
import type { AnswerKey, Assessment, GenerationLog, Question } from '../../lib/types';
import QuestionEditorCard, { type QuestionSavePatch } from './components/QuestionEditorCard';
import SampleDataGroundTruthPanel from './components/SampleDataGroundTruthPanel';
import ValidationSelfCheckPanel from './components/ValidationSelfCheckPanel';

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
      const newSeed = randomVariationSeed();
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

  const handleSaveQuestion = useCallback(async (q: Question, patch: QuestionSavePatch) => {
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
  }, []);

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
    [assessment],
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
          <Link
            to="/admin/assessments"
            className="text-sm font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
          >
            ← Back to Assessments &amp; AI Studio
          </Link>
        </div>

        {error && <div className="mb-4"><Alert tone="rose">{error}</Alert></div>}
        {notice && <div className="mb-4"><Alert tone="emerald">{notice}</Alert></div>}

        {/* Top header card */}
        <div className="mb-6 flex flex-wrap items-start justify-between gap-4 rounded-xl border border-slate-200 bg-surface p-5 shadow-sm">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={assessmentStatusTone(assessment.status)}>{assessment.status}</Badge>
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
          <ValidationSelfCheckPanel validation={validation} />
          <SampleDataGroundTruthPanel
            assessment={assessment}
            genLog={genLog}
            isDraft={isDraft}
            regenerating={busyAction === 'regen-data'}
            onRegenerateData={() => void handleRegenerateData()}
            onDownloadZip={() => void handleDownloadZip()}
          />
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
