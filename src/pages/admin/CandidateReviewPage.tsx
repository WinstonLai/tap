import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import AdminHeader from '../../components/AdminHeader';
import { Alert, Badge, Button, ConfirmModal, Modal, Spinner } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { hasDiagramContent } from '../../lib/diagram/diagramScene';
import { renderSceneToPng } from '../../lib/diagram/diagramSnapshot';
import { elapsedSeconds, formatDateTimeExactSgt, formatDuration, isExpired } from '../../lib/format';
import { renderAnswerHtml } from '../../lib/richtext/answerHtml';
import { computeAutoMarks, sectionTotals } from '../../lib/scoring/marking';
import { errorMessage, supabase } from '../../lib/supabase';
import type { Answer, AnswerKey, Assessment, Candidate, Mark, Question } from '../../lib/types';
import ReviewQuestionCard from './components/ReviewQuestionCard';

const loadDiagramViewerModal = () => import('../../components/DiagramViewerModal');
const DiagramViewerModal = lazy(loadDiagramViewerModal);

export default function CandidateReviewPage() {
  const { candidateId } = useParams();
  const { user } = useAuth();

  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [keys, setKeys] = useState<Record<string, AnswerKey>>({});
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [renderedDiagrams, setRenderedDiagrams] = useState<Record<string, string | null>>({});

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingQ, setSavingQ] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [includeRubric, setIncludeRubric] = useState(true);
  const [includeModelAnswers, setIncludeModelAnswers] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [viewingDiagramQId, setViewingDiagramQId] = useState<string | null>(null);
  const [closeOutOpen, setCloseOutOpen] = useState(false);
  const [closeOutError, setCloseOutError] = useState<string | null>(null);
  const [closingOut, setClosingOut] = useState(false);

  const candidateRef = useRef<Candidate | null>(null);
  candidateRef.current = candidate;
  const questionsRef = useRef<Question[]>([]);
  questionsRef.current = questions;
  const marksRef = useRef<Record<string, Mark>>({});
  marksRef.current = marks;

  const renderDiagramsAsync = useCallback(
    async (qList: Question[], ansMap: Record<string, Answer>, isActive: () => boolean) => {
      const targets = qList.filter(
        (q) => q.answer_type === 'diagram_plus_text' && hasDiagramContent(ansMap[q.id]?.diagram_scene),
      );
      if (!targets.length) {
        if (isActive()) setRenderedDiagrams({});
        return;
      }
      const rendered = await Promise.all(
        targets.map(async (q) => {
          try {
            return [q.id, await renderSceneToPng(ansMap[q.id]?.diagram_scene)] as const;
          } catch {
            return [q.id, null] as const;
          }
        }),
      );
      if (isActive()) setRenderedDiagrams(Object.fromEntries(rendered));
    },
    [],
  );

  const refreshAndPersistAutoScores = useCallback(
    async (targetCandidate: Candidate, qList: Question[]) => {
      const [ansRes, kRes, mRes] = await Promise.all([
        supabase.from('answers').select('*').eq('candidate_id', targetCandidate.id),
        supabase.from('answer_key').select('*').eq('assessment_id', targetCandidate.assessment_id),
        supabase.from('marks').select('*').eq('candidate_id', targetCandidate.id),
      ]);
      if (ansRes.error || kRes.error || mRes.error) {
        throw ansRes.error ?? kRes.error ?? mRes.error;
      }
      const freshAnswers = Object.fromEntries(((ansRes.data ?? []) as Answer[]).map((a) => [a.question_id, a]));
      const freshKeys = Object.fromEntries(((kRes.data ?? []) as AnswerKey[]).map((k) => [k.question_id, k]));
      const persistedMarks = Object.fromEntries(((mRes.data ?? []) as Mark[]).map((m) => [m.question_id, m]));

      const { changed, marks: computed } = computeAutoMarks(
        targetCandidate.id,
        targetCandidate.assessment_id,
        qList,
        freshKeys,
        freshAnswers,
        persistedMarks,
      );
      if (changed.length && targetCandidate.status === 'submitted') {
        const { error: upErr } = await supabase
          .from('marks')
          .upsert(changed, { onConflict: 'candidate_id,question_id' });
        if (upErr) throw upErr;
      }
      setAnswers(freshAnswers);
      setKeys(freshKeys);
      setMarks(computed);
      void renderDiagramsAsync(qList, freshAnswers, () => true);
    },
    [renderDiagramsAsync],
  );

  useEffect(() => {
    if (!candidateId) return;
    let active = true;
    (async () => {
      // Clear stale state when switching candidateId so an error never leaves the prior candidate visible
      setCandidate(null);
      setAssessment(null);
      setQuestions([]);
      setAnswers({});
      setKeys({});
      setMarks({});
      setRenderedDiagrams({});
      setViewingDiagramQId(null);
      setLoading(true);
      setError(null);
      try {
        // Wave 1: fetch candidate alongside candidate-keyed answers & marks concurrently
        const [candRes, ansRes, mRes] = await Promise.all([
          supabase.from('candidates').select('*').eq('id', candidateId).maybeSingle(),
          supabase.from('answers').select('*').eq('candidate_id', candidateId),
          supabase.from('marks').select('*').eq('candidate_id', candidateId),
        ]);
        if (candRes.error || !candRes.data) throw candRes.error ?? new Error('Candidate not found');
        const c = candRes.data as Candidate;

        // Wave 2: fetch assessment-keyed rows concurrently
        const [aRes, qRes, kRes] = await Promise.all([
          supabase.from('assessments').select('*').eq('id', c.assessment_id).maybeSingle(),
          supabase.from('questions').select('*').eq('assessment_id', c.assessment_id).order('sort_order'),
          supabase.from('answer_key').select('*').eq('assessment_id', c.assessment_id),
        ]);
        if (aRes.error || qRes.error || ansRes.error || kRes.error || mRes.error) {
          throw aRes.error ?? qRes.error ?? ansRes.error ?? kRes.error ?? mRes.error;
        }
        if (!active) return;

        const qList = (qRes.data ?? []) as Question[];
        const ansMap = Object.fromEntries(((ansRes.data ?? []) as Answer[]).map((a) => [a.question_id, a]));
        const keyMap = Object.fromEntries(((kRes.data ?? []) as AnswerKey[]).map((k) => [k.question_id, k]));
        let markMap = Object.fromEntries(((mRes.data ?? []) as Mark[]).map((m) => [m.question_id, m]));

        // Automatically compute keyword auto-scores on review.
        // Only persist `marks` rows for submitted candidates so viewing an in-progress/not-started
        // candidate never turns "not marked" into stale scores or corrupts competition rankings.
        const { changed, marks: computed } = computeAutoMarks(c.id, c.assessment_id, qList, keyMap, ansMap, markMap);
        if (changed.length) {
          if (c.status === 'submitted') {
            const { error: upsertErr } = await supabase
              .from('marks')
              .upsert(changed, { onConflict: 'candidate_id,question_id' });
            if (upsertErr) throw upsertErr;
            if (!active) return;
          }
          markMap = computed;
        }

        setCandidate(c);
        setAssessment((aRes.data as Assessment | null) ?? null);
        setQuestions(qList);
        setAnswers(ansMap);
        setKeys(keyMap);
        setMarks(markMap);
        setLoading(false);

        // Safely re-render diagrams asynchronously from diagram_scene (never blocking page load
        // and only for diagram_plus_text questions)
        void renderDiagramsAsync(qList, ansMap, () => active);
      } catch (e) {
        if (active) setError(await errorMessage(e));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [candidateId, renderDiagramsAsync]);

  const totals = useMemo(() => sectionTotals(questions, marks), [questions, marks]);

  const renderedHtmlByQid = useMemo(() => {
    const out: Record<string, string> = {};
    for (const q of questions) {
      out[q.id] = renderAnswerHtml(answers[q.id]?.rich_text_json);
    }
    return out;
  }, [questions, answers]);

  // Warm the interactive diagram viewer chunk in the background when any answer includes a diagram.
  useEffect(() => {
    const hasAnyDiagram = Object.values(answers).some((a) => hasDiagramContent(a?.diagram_scene));
    if (!hasAnyDiagram) return;
    const id = window.setTimeout(() => {
      void loadDiagramViewerModal();
    }, 250);
    return () => window.clearTimeout(id);
  }, [answers]);

  const viewingQuestion = useMemo(
    () => (viewingDiagramQId ? questions.find((q) => q.id === viewingDiagramQId) ?? null : null),
    [viewingDiagramQId, questions],
  );
  const viewingScene = viewingQuestion ? answers[viewingQuestion.id]?.diagram_scene ?? null : null;

  const handleRecalculate = async () => {
    if (!candidate) return;
    setError(null);
    try {
      await refreshAndPersistAutoScores(candidate, questions);
    } catch (e) {
      setError(await errorMessage(e));
    }
  };

  const handleSaveMark = useCallback(
    async (questionId: string, finalScoreRaw: string, comment: string) => {
      const currentCandidate = candidateRef.current;
      if (!currentCandidate) return;
      const question = questionsRef.current.find((q) => q.id === questionId);
      const maxScore = question ? Number(question.max_score) : 100;
      const trimmed = finalScoreRaw.trim();
      let finalScore: number | null = null;
      if (trimmed !== '') {
        const parsed = Number(trimmed);
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > maxScore) {
          setError(`Final score for ${questionId} must be between 0 and ${maxScore} (or blank to use auto-score).`);
          return;
        }
        finalScore = parsed;
      }

      setSavingQ(questionId);
      setError(null);
      try {
        const prev = marksRef.current[questionId];
        const row = {
          candidate_id: currentCandidate.id,
          assessment_id: currentCandidate.assessment_id,
          question_id: questionId,
          auto_score: prev?.auto_score ?? null,
          rubric_hits: prev?.rubric_hits ?? null,
          final_score: finalScore,
          reviewer_comment: comment.trim() || null,
          reviewed_by: user?.id ?? null,
          reviewed_at: new Date().toISOString(),
        };
        const { data, error: upErr } = await supabase
          .from('marks')
          .upsert(row, { onConflict: 'candidate_id,question_id' })
          .select()
          .single();
        if (upErr) {
          setError(await errorMessage(upErr));
          return;
        }
        setMarks((m) => ({ ...m, [questionId]: data as Mark }));
      } catch (e) {
        setError(await errorMessage(e));
      } finally {
        setSavingQ(null);
      }
    },
    [user?.id],
  );

  const handleCloseOut = async () => {
    if (!candidate) return;
    setClosingOut(true);
    setCloseOutError(null);
    setError(null);
    try {
      const { data, error: rpcErr } = await supabase.rpc('admin_close_submission', {
        p_candidate_id: candidate.id,
      });
      if (rpcErr || !data) {
        setCloseOutError(await errorMessage(rpcErr ?? 'Failed to close out candidate submission'));
        return;
      }
      const updated = data as Candidate;
      // Reflect committed submitted status immediately even if subsequent auto-score persistence fails
      setCandidate(updated);

      // Re-fetch fresh answers, answer_key, and persisted DB marks (NOT preview-only React state)
      // so computeAutoMarks accurately persists all missing auto-scores to Postgres.
      await refreshAndPersistAutoScores(updated, questions);
      setCloseOutOpen(false);
    } catch (e) {
      setCloseOutError(await errorMessage(e));
    } finally {
      setClosingOut(false);
    }
  };

  const handleExportWord = async () => {
    if (!candidate || !assessment) return;
    setExporting(true);
    setExportError(null);
    setError(null);
    try {
      const [{ buildCandidateReportBlob }, { saveAs }] = await Promise.all([
        import('../../lib/scoring/exportDocx'),
        import('file-saver'),
      ]);
      const blob = await buildCandidateReportBlob(assessment, candidate, questions, answers, marks, keys, {
        includeRubric,
        includeModelAnswers,
        renderedDiagrams,
      });
      const safeName = (candidate.full_name || candidate.email).replace(/[^a-z0-9]+/gi, '_');
      saveAs(blob, `Healthy365_Review_${safeName}.docx`);
      setExportOpen(false);
    } catch (e) {
      setExportError(await errorMessage(e));
    } finally {
      setExporting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen">
        <AdminHeader />
        <div className="mx-auto max-w-6xl p-8">
          <Spinner label="Loading candidate submission & auto-scoring…" />
        </div>
      </div>
    );
  }

  const elapsed = elapsedSeconds(candidate?.started_at, candidate?.submitted_at);

  return (
    <div className="min-h-screen">
      <AdminHeader />
      <main className="mx-auto max-w-7xl px-4 py-6">
        <div className="mb-4">
          <Link to="/admin" className="text-sm font-medium text-emerald-700 dark:text-emerald-400 hover:underline">
            ← Back to Candidates
          </Link>
        </div>

        {error && <div className="mb-4"><Alert tone="rose">{error}</Alert></div>}

        {candidate && assessment && (
          <>
            {candidate.status === 'in_progress' && (
              <div className="mb-4">
                <Alert tone={isExpired(candidate.access_expires_at) ? 'amber' : 'sky'}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span>
                      {isExpired(candidate.access_expires_at)
                        ? 'This candidate’s access window expired before they clicked Submit. Auto-scores shown below are preview-only until you close out their submission.'
                        : 'This candidate is still in progress. Auto-scores shown below are preview-only until submitted.'}
                    </span>
                    <Button
                      size="sm"
                      onClick={() => {
                        setCloseOutError(null);
                        setCloseOutOpen(true);
                      }}
                    >
                      Close out &amp; submit
                    </Button>
                  </div>
                </Alert>
              </div>
            )}

            <div className="mb-6 flex flex-wrap items-start justify-between gap-4 rounded-xl border border-slate-200 bg-surface p-5 shadow-sm">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl font-bold text-slate-800">{candidate.full_name || candidate.email}</h1>
                  <Badge tone={candidate.status === 'submitted' ? 'emerald' : 'sky'}>{candidate.status}</Badge>
                  <Badge tone="indigo">{assessment.cycle_name}</Badge>
                </div>
                <p className="mt-1 text-sm text-slate-600">
                  {candidate.email} · Variation: <strong>{assessment.title}</strong>
                </p>
                <div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-500">
                  <span>
                    Active time:{' '}
                    <strong className="font-mono text-slate-700">{formatDuration(candidate.active_seconds)}</strong>
                  </span>
                  <span title="Server-stamped wall clock from when candidate first opened the assessment to submission">
                    Elapsed:{' '}
                    <strong className="font-mono text-slate-700">
                      {elapsed !== null ? formatDuration(elapsed) : '—'}
                    </strong>
                  </span>
                  <span>
                    Started:{' '}
                    <strong className="font-mono text-slate-700">{formatDateTimeExactSgt(candidate.started_at)}</strong>
                  </span>
                  <span>
                    Submitted:{' '}
                    <strong className="font-mono text-slate-700">
                      {formatDateTimeExactSgt(candidate.submitted_at)}
                    </strong>
                  </span>
                </div>
              </div>

              <div className="flex flex-col items-end gap-2">
                <div className="text-right">
                  <p className="text-xs uppercase text-slate-500">Total Score</p>
                  <p className="font-mono text-2xl font-bold text-emerald-700 dark:text-emerald-300">
                    {totals.total} / {totals.max}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" onClick={handleRecalculate}>
                    Recalculate auto-scores
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setExportError(null);
                      setExportOpen(true);
                    }}
                  >
                    Export to Word
                  </Button>
                </div>
              </div>
            </div>

            <div className="space-y-6">
              {questions.map((q) => (
                <ReviewQuestionCard
                  key={q.id}
                  question={q}
                  answer={answers[q.id]}
                  answerKey={keys[q.id]}
                  mark={marks[q.id]}
                  renderedHtml={renderedHtmlByQid[q.id] ?? ''}
                  diagImg={renderedDiagrams[q.id]}
                  saving={savingQ === q.id}
                  onViewDiagram={setViewingDiagramQId}
                  onSaveMark={handleSaveMark}
                />
              ))}
            </div>
          </>
        )}
      </main>

      {viewingQuestion && viewingScene && hasDiagramContent(viewingScene) && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]">
              <div className="rounded-xl border border-slate-200 bg-surface-raised px-6 py-4 shadow-xl">
                <Spinner label="Opening full-screen interactive diagram…" />
              </div>
            </div>
          }
        >
          <DiagramViewerModal
            key={viewingQuestion.id}
            scene={viewingScene}
            title={`${viewingQuestion.id}. ${viewingQuestion.title}`}
            subtitle={candidate ? candidate.full_name || candidate.email : undefined}
            modelAnswerMd={keys[viewingQuestion.id]?.model_answer_md ?? null}
            rubricHits={marks[viewingQuestion.id]?.rubric_hits ?? null}
            onClose={() => setViewingDiagramQId(null)}
          />
        </Suspense>
      )}

      <ConfirmModal
        open={closeOutOpen}
        title="Close Out & Submit Assessment"
        message={
          candidate
            ? `Close out ${candidate.full_name || candidate.email} as submitted using their saved answers? Active time will be banked up to their expiry window, submitted time will be capped at their access deadline, and auto-scores will be saved for ranking.`
            : undefined
        }
        confirmLabel="Close out & submit"
        busy={closingOut}
        onConfirm={() => void handleCloseOut()}
        onCancel={() => {
          setCloseOutError(null);
          setCloseOutOpen(false);
        }}
      >
        {closeOutError && <Alert tone="rose">{closeOutError}</Alert>}
      </ConfirmModal>

      <Modal
        open={exportOpen}
        title="Export Candidate Word Report"
        onClose={() => {
          setExportError(null);
          setExportOpen(false);
        }}
      >
        <div className="space-y-3 text-sm">
          {exportError && <Alert tone="rose">{exportError}</Alert>}
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={includeRubric} onChange={(e) => setIncludeRubric(e.target.checked)} />
            Include keyword rubric check results
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={includeModelAnswers}
              onChange={(e) => setIncludeModelAnswers(e.target.checked)}
            />
            Include model answers
          </label>
          <div className="flex justify-end gap-2 pt-3">
            <Button variant="secondary" onClick={() => setExportOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleExportWord} disabled={exporting}>
              {exporting ? 'Generating .docx…' : 'Download .docx'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
