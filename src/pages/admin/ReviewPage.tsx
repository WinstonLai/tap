import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { saveAs } from 'file-saver';
import { errorMessage, supabase } from '../../lib/supabase';
import { useAuth } from '../../lib/auth';
import type { Answer, AnswerKey, Assessment, Candidate, Mark, Question } from '../../lib/types';
import {
  describeAnswerTimestamp,
  elapsedSeconds,
  formatDateTimeExactSgt,
  formatDuration,
  isExpired,
} from '../../lib/format';
import { computeAutoMarks, effectiveScore, sectionTotals } from '../../lib/marking';
import { renderAnswerHtml } from '../../lib/answerHtml';
import { hasDiagramContent } from '../../lib/diagramScene';
import { renderSceneToPng } from '../../lib/diagramSnapshot';
import { buildCandidateReportBlob } from '../../lib/exportDocx';
import AdminHeader from './AdminHeader';
import { Alert, Badge, Button, ConfirmModal, Markdown, Modal, Spinner } from '../../components/ui';

const loadDiagramViewerModal = () => import('../../components/DiagramViewerModal');
const DiagramViewerModal = lazy(loadDiagramViewerModal);

function MaximizeIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      <path d="M15 3h6v6" />
      <path d="M9 21H3v-6" />
      <path d="M21 3l-7 7" />
      <path d="M3 21l7-7" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  );
}

export default function ReviewPage() {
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

  const renderDiagramsAsync = async (
    qList: Question[],
    ansMap: Record<string, Answer>,
    isActive: () => boolean,
  ) => {
    const diagEntries: Record<string, string | null> = {};
    for (const q of qList) {
      if (q.answer_type !== 'diagram_plus_text') continue;
      const scene = ansMap[q.id]?.diagram_scene;
      if (hasDiagramContent(scene)) {
        try {
          diagEntries[q.id] = await renderSceneToPng(scene);
        } catch {
          diagEntries[q.id] = null;
        }
        if (!isActive()) return;
      }
    }
    if (isActive()) setRenderedDiagrams(diagEntries);
  };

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
        const { data: cand, error: cErr } = await supabase
          .from('candidates')
          .select('*')
          .eq('id', candidateId)
          .maybeSingle();
        if (cErr || !cand) throw cErr ?? new Error('Candidate not found');
        const c = cand as Candidate;

        const [aRes, qRes, ansRes, kRes, mRes] = await Promise.all([
          supabase.from('assessments').select('*').eq('id', c.assessment_id).maybeSingle(),
          supabase.from('questions').select('*').eq('assessment_id', c.assessment_id).order('sort_order'),
          supabase.from('answers').select('*').eq('candidate_id', c.id),
          supabase.from('answer_key').select('*').eq('assessment_id', c.assessment_id),
          supabase.from('marks').select('*').eq('candidate_id', c.id),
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
  }, [candidateId]);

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
      const [ansRes, kRes, mRes] = await Promise.all([
        supabase.from('answers').select('*').eq('candidate_id', candidate.id),
        supabase.from('answer_key').select('*').eq('assessment_id', candidate.assessment_id),
        supabase.from('marks').select('*').eq('candidate_id', candidate.id),
      ]);
      if (ansRes.error || kRes.error || mRes.error) {
        throw ansRes.error ?? kRes.error ?? mRes.error;
      }
      const freshAnswers = Object.fromEntries(((ansRes.data ?? []) as Answer[]).map((a) => [a.question_id, a]));
      const freshKeys = Object.fromEntries(((kRes.data ?? []) as AnswerKey[]).map((k) => [k.question_id, k]));
      const freshMarks = Object.fromEntries(((mRes.data ?? []) as Mark[]).map((m) => [m.question_id, m]));

      const { changed, marks: next } = computeAutoMarks(
        candidate.id,
        candidate.assessment_id,
        questions,
        freshKeys,
        freshAnswers,
        freshMarks,
      );
      if (changed.length && candidate.status === 'submitted') {
        const { error: upErr } = await supabase.from('marks').upsert(changed, { onConflict: 'candidate_id,question_id' });
        if (upErr) throw upErr;
      }
      setAnswers(freshAnswers);
      setKeys(freshKeys);
      setMarks(next);
      void renderDiagramsAsync(questions, freshAnswers, () => true);
    } catch (e) {
      setError(await errorMessage(e));
    }
  };

  const handleSaveMark = async (questionId: string, finalScoreRaw: string, comment: string) => {
    if (!candidate) return;
    const question = questions.find((q) => q.id === questionId);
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
      const prev = marks[questionId];
      const row = {
        candidate_id: candidate.id,
        assessment_id: candidate.assessment_id,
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
  };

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
      const [ansRes, kRes, mRes] = await Promise.all([
        supabase.from('answers').select('*').eq('candidate_id', updated.id),
        supabase.from('answer_key').select('*').eq('assessment_id', updated.assessment_id),
        supabase.from('marks').select('*').eq('candidate_id', updated.id),
      ]);
      if (ansRes.error || kRes.error || mRes.error) {
        throw ansRes.error ?? kRes.error ?? mRes.error;
      }
      const freshAnswers = Object.fromEntries(((ansRes.data ?? []) as Answer[]).map((a) => [a.question_id, a]));
      const freshKeys = Object.fromEntries(((kRes.data ?? []) as AnswerKey[]).map((k) => [k.question_id, k]));
      const persistedMarks = Object.fromEntries(((mRes.data ?? []) as Mark[]).map((m) => [m.question_id, m]));

      const { changed, marks: computed } = computeAutoMarks(
        updated.id,
        updated.assessment_id,
        questions,
        freshKeys,
        freshAnswers,
        persistedMarks,
      );
      if (changed.length) {
        const { error: upErr } = await supabase
          .from('marks')
          .upsert(changed, { onConflict: 'candidate_id,question_id' });
        if (upErr) throw upErr;
      }
      setAnswers(freshAnswers);
      setKeys(freshKeys);
      setMarks(computed);
      void renderDiagramsAsync(questions, freshAnswers, () => true);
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
                  <span>Active time: <strong className="font-mono text-slate-700">{formatDuration(candidate.active_seconds)}</strong></span>
                  <span title="Server-stamped wall clock from when candidate first opened the assessment to submission">
                    Elapsed: <strong className="font-mono text-slate-700">{elapsed !== null ? formatDuration(elapsed) : '—'}</strong>
                  </span>
                  <span>Started: <strong className="font-mono text-slate-700">{formatDateTimeExactSgt(candidate.started_at)}</strong></span>
                  <span>Submitted: <strong className="font-mono text-slate-700">{formatDateTimeExactSgt(candidate.submitted_at)}</strong></span>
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
              {questions.map((q) => {
                const ans = answers[q.id];
                const key = keys[q.id];
                const mark = marks[q.id];
                const eff = effectiveScore(mark);
                const renderedHtml = renderedHtmlByQid[q.id] ?? '';
                const diagImg = renderedDiagrams[q.id];
                const hasDiagram = q.answer_type === 'diagram_plus_text' && hasDiagramContent(ans?.diagram_scene);
                const answerTs = describeAnswerTimestamp(ans);

                return (
                  <section key={q.id} className="rounded-xl border border-slate-200 bg-surface p-6 shadow-sm">
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                      <div>
                        <span className="text-xs font-medium text-slate-500">{q.section_title}</span>
                        <h2 className="text-lg font-semibold text-slate-800">
                          {q.id}. {q.title}
                        </h2>
                      </div>
                      <div className="flex items-center gap-2 font-mono text-sm">
                        <Badge tone="slate">Auto: {mark?.auto_score ?? '—'}</Badge>
                        <Badge tone="emerald">Effective: {eff} / {q.max_score}</Badge>
                      </div>
                    </div>

                    <details className="mb-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
                      <summary className="cursor-pointer font-medium text-slate-700">Question prompt</summary>
                      <div className="mt-2">
                        <Markdown md={q.prompt_md} />
                      </div>
                    </details>

                    <div className="grid gap-6 lg:grid-cols-2">
                      {/* Candidate answer */}
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                          <h3 className="text-xs font-semibold uppercase text-slate-500">Candidate Answer</h3>
                          {answerTs && (
                            <div
                              className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-xs text-slate-500"
                              title={answerTs.tooltip}
                            >
                              <span className="inline-flex items-center gap-1">
                                <ClockIcon />
                                <span>{answerTs.primaryLabel}:</span>
                                <time dateTime={answerTs.updatedAtIso} className="text-slate-700">
                                  {answerTs.updatedAtDisplay}
                                </time>
                              </span>
                              {answerTs.createdAtDisplay && answerTs.createdAtIso && (
                                <span>
                                  · First saved:{' '}
                                  <time dateTime={answerTs.createdAtIso} className="text-slate-700">
                                    {answerTs.createdAtDisplay}
                                  </time>
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                        {ans?.code?.trim() && (
                          <div>
                            <Badge tone="sky">{ans.code_language.toUpperCase()}</Badge>
                            <pre className="mt-1.5 max-h-96 overflow-auto rounded-lg bg-code-bg p-3 text-xs text-code-fg">
                              <code>{ans.code}</code>
                            </pre>
                          </div>
                        )}
                        {(diagImg || hasDiagram) && (
                          <div className="overflow-hidden rounded-lg border border-slate-200 bg-surface">
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1.5">
                              <span className="text-xs font-medium text-slate-600">Candidate Diagram</span>
                              {hasDiagram && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  className="h-7 whitespace-nowrap"
                                  onClick={() => setViewingDiagramQId(q.id)}
                                  aria-label={`Open ${q.id} diagram in full screen interactive view`}
                                  title="Inspect diagram in full screen (pan & zoom)"
                                >
                                  <MaximizeIcon />
                                  <span>Full screen</span>
                                </Button>
                              )}
                            </div>
                            {diagImg ? (
                              <button
                                type="button"
                                onClick={() => hasDiagram && setViewingDiagramQId(q.id)}
                                disabled={!hasDiagram}
                                className="group relative block w-full cursor-zoom-in bg-white p-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500 disabled:cursor-default"
                                aria-label={`Inspect ${q.id} diagram in full screen interactive view`}
                                title="Click to open interactive full-screen view (pan & zoom)"
                              >
                                <img src={diagImg} alt={`${q.id} diagram`} className="max-h-96 w-full object-contain" />
                                {hasDiagram && (
                                  <span className="pointer-events-none absolute right-3 bottom-3 rounded-md bg-slate-900/80 px-2.5 py-1 text-xs font-medium text-white opacity-0 shadow-sm transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                                    Click to pan &amp; zoom in full screen
                                  </span>
                                )}
                              </button>
                            ) : (
                              <div className="flex flex-wrap items-center justify-between gap-3 bg-surface p-4 text-sm text-slate-600">
                                <span>Interactive diagram available (thumbnail preview unavailable).</span>
                                <Button type="button" size="sm" onClick={() => setViewingDiagramQId(q.id)}>
                                  <MaximizeIcon />
                                  <span>Open interactive view</span>
                                </Button>
                              </div>
                            )}
                          </div>
                        )}
                        {renderedHtml ? (
                          <div
                            className="prose prose-sm max-w-none prose-slate rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:prose-invert prose-pre:bg-code-bg prose-pre:text-code-fg"
                            dangerouslySetInnerHTML={{ __html: renderedHtml }}
                          />
                        ) : (
                          !ans?.code?.trim() && !diagImg && !hasDiagram && (
                            <p className="italic text-sm text-slate-500">No answer submitted.</p>
                          )
                        )}
                      </div>

                      {/* Model answer + Rubric + Reviewer Override */}
                      <div className="space-y-4">
                        <div>
                          <h3 className="mb-1.5 text-xs font-semibold uppercase text-slate-500">Model Answer</h3>
                          <div className="max-h-80 overflow-y-auto rounded-lg border border-emerald-200 bg-emerald-50/40 p-3.5">
                            <Markdown md={key?.model_answer_md ?? '*No model answer configured.*'} />
                          </div>
                        </div>

                        {mark?.rubric_hits && mark.rubric_hits.length > 0 && (
                          <div>
                            <h3 className="mb-1.5 text-xs font-semibold uppercase text-slate-500">Keyword Rubric Checks</h3>
                            <ul className="space-y-1 text-xs">
                              {mark.rubric_hits.map((h) => (
                                <li key={h.id} className="flex items-center justify-between gap-2 rounded bg-slate-50 px-2.5 py-1.5">
                                  <span className="flex flex-wrap items-center gap-1.5">
                                    <span>
                                      <span
                                        className={
                                          h.matched
                                            ? 'mr-1.5 font-bold text-emerald-700 dark:text-emerald-400'
                                            : 'mr-1.5 font-bold text-rose-700 dark:text-rose-400'
                                        }
                                      >
                                        {h.matched ? '✓' : '✗'}
                                      </span>
                                      {h.label}
                                    </span>
                                    {h.matchedViaFallback && (
                                      <Badge tone="amber">matched in notes, not code</Badge>
                                    )}
                                  </span>
                                  <span className="font-mono text-slate-500">
                                    {h.matched ? h.points : 0}/{h.points}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        <ReviewerOverrideForm
                          maxScore={Number(q.max_score)}
                          initialFinalScore={mark?.final_score ?? null}
                          initialComment={mark?.reviewer_comment ?? ''}
                          saving={savingQ === q.id}
                          onSave={(scoreStr, comment) => handleSaveMark(q.id, scoreStr, comment)}
                        />
                      </div>
                    </div>
                  </section>
                );
              })}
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

function ReviewerOverrideForm({
  maxScore,
  initialFinalScore,
  initialComment,
  saving,
  onSave,
}: {
  maxScore: number;
  initialFinalScore: number | null;
  initialComment: string;
  saving: boolean;
  onSave: (scoreStr: string, comment: string) => void;
}) {
  const [scoreStr, setScoreStr] = useState(initialFinalScore === null ? '' : String(initialFinalScore));
  const [comment, setComment] = useState(initialComment);
  const [validationErr, setValidationErr] = useState<string | null>(null);

  useEffect(() => {
    setScoreStr(initialFinalScore === null ? '' : String(initialFinalScore));
    setComment(initialComment);
    setValidationErr(null);
  }, [initialFinalScore, initialComment]);

  const handleSubmit = () => {
    const trimmed = scoreStr.trim();
    if (trimmed !== '') {
      const n = Number(trimmed);
      if (!Number.isFinite(n) || n < 0 || n > maxScore) {
        setValidationErr(`Enter a score between 0 and ${maxScore} (or leave blank).`);
        return;
      }
    }
    setValidationErr(null);
    onSave(scoreStr, comment);
  };

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      {validationErr && <p className="mb-2 text-xs font-medium text-rose-700 dark:text-rose-400">{validationErr}</p>}
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-36">
          <label className="block text-xs font-medium text-slate-600">Final score override</label>
          <input
            type="number"
            step="0.5"
            min="0"
            max={maxScore}
            placeholder="Auto"
            value={scoreStr}
            onChange={(e) => {
              setScoreStr(e.target.value);
              if (validationErr) setValidationErr(null);
            }}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-2.5 py-1.5 text-sm text-slate-800"
          />
        </div>
        <div className="min-w-[200px] flex-1">
          <label className="block text-xs font-medium text-slate-600">Reviewer comment</label>
          <input
            type="text"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Notes for hiring panel…"
            className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-2.5 py-1.5 text-sm text-slate-800"
          />
        </div>
        <Button size="sm" onClick={handleSubmit} disabled={saving}>
          {saving ? 'Saving…' : 'Save mark'}
        </Button>
      </div>
    </div>
  );
}
