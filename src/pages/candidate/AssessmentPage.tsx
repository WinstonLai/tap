import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorMessage, supabase } from '../../lib/supabase';
import { useAuth } from '../../lib/auth';
import type { Answer, AnswerPatch, Assessment, CodeLanguage, Question } from '../../lib/types';
import { formatDuration } from '../../lib/format';
import { isAnswered } from '../../lib/marking';
import { useActiveTimer } from '../../lib/useActiveTimer';
import { useAutosave } from '../../lib/useAutosave';
import { flushAllDiagrams, hasDirtyDiagrams } from '../../lib/diagramFlush';
import CandidateHeader from '../../components/CandidateHeader';
import RichTextEditor from '../../components/RichTextEditor';
import CodeEditor from '../../components/CodeEditor';
import { Alert, Badge, Button, Markdown, Modal, Spinner } from '../../components/ui';

const loadDiagramEditor = () => import('../../components/DiagramEditor');
const DiagramEditor = lazy(loadDiagramEditor);

export default function AssessmentPage() {
  const { candidate, refreshCandidate, signOut } = useAuth();
  const navigate = useNavigate();

  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [activeId, setActiveId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [recoveredCount, setRecoveredCount] = useState(0);
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [savingExit, setSavingExit] = useState(false);
  const switchingRef = useRef(false);
  const serverUpdatedAtRef = useRef<Record<string, string | null>>({});

  const canEdit = Boolean(candidate && candidate.is_active && candidate.status !== 'submitted');

  const {
    status: saveStatus,
    errorText: saveError,
    hasPermanentError,
    hasUnsavedChanges,
    enqueue,
    flushAll,
    recoverLocalEdits,
  } = useAutosave(candidate?.id, candidate?.assessment_id, canEdit);

  const { activeSeconds, isPaused, pause } = useActiveTimer({
    enabled: canEdit && !loading,
    initialSeconds: candidate?.active_seconds ?? 0,
    onAccessError: () => {
      void refreshCandidate();
    },
  });

  useEffect(() => {
    if (!candidate) return;
    let active = true;
    (async () => {
      setLoading(true);
      const [aRes, qRes, ansRes] = await Promise.all([
        supabase.from('assessments').select('*').eq('id', candidate.assessment_id).maybeSingle(),
        supabase.from('questions').select('*').eq('assessment_id', candidate.assessment_id).order('sort_order'),
        supabase.from('answers').select('*').eq('candidate_id', candidate.id),
      ]);
      if (!active) return;
      if (aRes.error || qRes.error || ansRes.error) {
        setLoadError(await errorMessage(aRes.error ?? qRes.error ?? ansRes.error));
        setLoading(false);
        return;
      }
      const qList = (qRes.data ?? []) as Question[];
      const serverMap: Record<string, Answer> = {};
      const updatedAtMap: Record<string, string | null> = {};
      for (const row of (ansRes.data ?? []) as Answer[]) {
        serverMap[row.question_id] = row;
        updatedAtMap[row.question_id] = row.updated_at ?? null;
      }
      serverUpdatedAtRef.current = updatedAtMap;
      const { merged, recoveredCount: rec } = recoverLocalEdits(serverMap);
      setAssessment((aRes.data as Assessment | null) ?? null);
      setQuestions(qList);
      setAnswers(merged);
      setRecoveredCount(rec);
      if (qList.length && !activeId) setActiveId(qList[0].id);
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [candidate?.id, candidate?.assessment_id]);

  // Warm the lazy Excalidraw bundle in the background if this assessment includes a diagram question.
  useEffect(() => {
    if (!questions.some((q) => q.answer_type === 'diagram_plus_text')) return;
    const id = window.setTimeout(() => {
      void loadDiagramEditor();
    }, 250);
    return () => window.clearTimeout(id);
  }, [questions]);

  const currentQ = useMemo(() => questions.find((q) => q.id === activeId) ?? questions[0] ?? null, [questions, activeId]);
  const currentIdx = currentQ ? questions.findIndex((q) => q.id === currentQ.id) : -1;

  const updateAnswer = (questionId: string, patch: AnswerPatch, channel: 'main' | 'diagram' = 'main') => {
    if (!candidate) return;
    setAnswers((prev) => {
      const existing: Answer = prev[questionId] ?? {
        candidate_id: candidate.id,
        assessment_id: candidate.assessment_id,
        question_id: questionId,
        rich_text_json: null,
        rich_text_html: null,
        rich_text_plain: null,
        code: null,
        code_language: 'sql',
        diagram_scene: null,
        diagram_png: null,
        updated_at: new Date().toISOString(),
      };
      return {
        ...prev,
        [questionId]: { ...existing, ...patch },
      };
    });
    enqueue(questionId, patch, channel, 800, serverUpdatedAtRef.current[questionId] ?? null);
  };

  // Warn before closing/reloading the tab if any edits are unsaved, in flight, or errored.
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasUnsavedChanges() || hasDirtyDiagrams()) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasUnsavedChanges]);

  const selectQuestion = async (nextId: string) => {
    if (switchingRef.current || nextId === currentQ?.id) return;
    switchingRef.current = true;
    try {
      await flushAllDiagrams();
      setActiveId(nextId);
    } finally {
      switchingRef.current = false;
    }
  };

  const handleGoOverview = async () => {
    setSavingExit(true);
    setLoadError(null);
    try {
      await flushAllDiagrams();
      const res = await flushAll();
      if (!res.ok) {
        setLoadError('Could not save all answers before leaving the workspace. Please fix any save error or check your connection and try again.');
        return;
      }
      await pause();
      await refreshCandidate();
      navigate('/');
    } catch (e) {
      setLoadError(await errorMessage(e));
    } finally {
      setSavingExit(false);
    }
  };

  const handleSaveAndExit = async () => {
    setSavingExit(true);
    setLoadError(null);
    try {
      await flushAllDiagrams();
      const res = await flushAll();
      if (!res.ok) {
        setLoadError('Could not save all answers before signing out. Please resolve the save error or check your connection and try again.');
        return;
      }
      await pause();
      await signOut();
    } catch (e) {
      setLoadError(await errorMessage(e));
    } finally {
      setSavingExit(false);
    }
  };

  const handleSubmit = async () => {
    if (hasPermanentError || submitting) return;
    setSubmitting(true);
    setLoadError(null);
    try {
      await flushAllDiagrams();
      const res = await flushAll();
      if (!res.ok) {
        setLoadError(
          res.hasPermanentError
            ? 'Submission blocked: one or more answers exceed the size limit or failed validation. Please fix the highlighted issue and try again.'
            : 'Submission blocked: could not save all answers to the server. Please check your connection and try again.',
        );
        setSubmitModalOpen(false);
        return;
      }
      const { error } = await supabase.rpc('submit_assessment');
      if (error) {
        setLoadError(await errorMessage(error));
        setSubmitModalOpen(false);
        return;
      }
      await refreshCandidate();
      navigate('/submitted', { replace: true });
    } catch (e) {
      setLoadError(await errorMessage(e));
      setSubmitModalOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const answeredCount = questions.filter((q) => isAnswered(answers[q.id])).length;
  const totalMarks = questions.reduce((n, q) => n + Number(q.max_score), 0);

  const saveLabel =
    saveStatus === 'saving'
      ? 'Saving…'
      : saveStatus === 'saved'
        ? 'All changes saved'
        : saveStatus === 'permanent_error'
          ? 'Not saved (action needed)'
          : saveStatus === 'error'
            ? 'Offline / retrying…'
            : 'Autosave ready';

  const saveChipTone =
    saveStatus === 'permanent_error'
      ? 'border-rose-200 bg-rose-50 text-rose-800 dark:text-rose-300'
      : saveStatus === 'error'
        ? 'border-amber-200 bg-amber-50 text-amber-800 dark:text-amber-300'
        : saveStatus === 'saved'
          ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:text-emerald-300'
          : 'border-slate-200 bg-slate-100 text-slate-700';

  if (loading) {
    return (
      <div className="min-h-screen">
        <CandidateHeader />
        <div className="mx-auto max-w-4xl p-8">
          <Spinner label="Loading assessment workspace…" />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <CandidateHeader
        subtitle={assessment?.cycle_name}
        right={
          <>
            <span className="hidden h-8 items-center whitespace-nowrap rounded-lg border border-slate-200 bg-slate-50 px-2.5 font-mono text-xs text-slate-700 sm:inline-flex">
              {isPaused ? 'Paused' : 'Active'}: {formatDuration(activeSeconds)}
            </span>
            <span
              className={`inline-flex h-8 items-center whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium ${saveChipTone}`}
            >
              {saveLabel}
            </span>
            <span className="hidden h-5 w-px bg-slate-200 sm:block" aria-hidden="true" />
            <Button
              variant="secondary"
              size="sm"
              className="h-8 whitespace-nowrap"
              onClick={handleGoOverview}
              disabled={savingExit || submitting}
            >
              Overview
            </Button>
            <Button
              variant="secondary"
              size="sm"
              className="h-8 whitespace-nowrap"
              onClick={handleSaveAndExit}
              disabled={savingExit}
            >
              {savingExit ? 'Saving…' : 'Save & exit'}
            </Button>
            <Button
              size="sm"
              className="h-8 whitespace-nowrap"
              onClick={() => setSubmitModalOpen(true)}
              disabled={hasPermanentError || Boolean(loadError) || questions.length === 0}
            >
              Review &amp; submit
            </Button>
          </>
        }
      />

      {assessment && (
        <div className="border-b border-slate-200 bg-surface/60">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5">
            <p className="text-sm font-medium leading-snug text-slate-700">{assessment.title}</p>
            {questions.length > 0 && (
              <p className="text-xs text-slate-500">
                {questions.length} {questions.length === 1 ? 'question' : 'questions'} · {totalMarks} marks
              </p>
            )}
          </div>
        </div>
      )}

      <div className="mx-auto grid max-w-7xl gap-6 px-4 py-6 lg:grid-cols-[260px_1fr]">
        {/* Question navigator */}
        <aside className="space-y-3">
          <div className="rounded-xl border border-slate-200 bg-surface p-4 shadow-sm">
            <div className="mb-3 flex items-center justify-between text-xs font-medium text-slate-500">
              <span>PROGRESS</span>
              <span>
                {answeredCount} / {questions.length} answered
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full rounded-full bg-emerald-600 transition-all"
                style={{ width: `${questions.length ? (answeredCount / questions.length) * 100 : 0}%` }}
              />
            </div>

            <nav className="mt-4 space-y-1">
              {questions.map((q) => {
                const answered = isAnswered(answers[q.id]);
                const selected = q.id === currentQ?.id;
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => void selectQuestion(q.id)}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                      selected
                        ? 'bg-emerald-50 font-semibold text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-200'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span className="truncate">
                      <span className="mr-1.5 font-mono">{q.id}</span>
                      {q.title}
                    </span>
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        answered ? 'bg-emerald-500' : 'bg-slate-300'
                      }`}
                      title={answered ? 'Answered' : 'Not answered'}
                    />
                  </button>
                );
              })}
            </nav>
          </div>
        </aside>

        {/* Main question editor */}
        <main className="space-y-4">
          {loadError && <Alert tone="rose">{loadError}</Alert>}
          {saveError && <Alert tone={hasPermanentError ? 'rose' : 'amber'}>{saveError}</Alert>}
          {recoveredCount > 0 && (
            <Alert tone="sky">
              Recovered {recoveredCount} unsynced local edit{recoveredCount === 1 ? '' : 's'} from this browser and queued them to save.
            </Alert>
          )}

          {currentQ && (
            <div className="rounded-xl border border-slate-200 bg-surface p-6 shadow-sm">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge tone="indigo">{currentQ.section_title}</Badge>
                  <Badge tone="slate">{currentQ.max_score} marks</Badge>
                  <Badge tone="sky">
                    {currentQ.answer_type === 'code'
                      ? 'SQL / PySpark'
                      : currentQ.answer_type === 'diagram_plus_text'
                        ? 'Diagram + Explanation'
                        : 'Written Response'}
                  </Badge>
                </div>
                <span className="font-mono text-xs text-slate-500">
                  Question {currentIdx + 1} of {questions.length}
                </span>
              </div>

              <h1 className="text-xl font-bold text-slate-800">
                {currentQ.id}. {currentQ.title}
              </h1>

              <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
                <Markdown md={currentQ.prompt_md} />
              </div>

              <div className="mt-6 space-y-5">
                {currentQ.answer_type === 'code' && (
                  <>
                    <div>
                      <label className="mb-2 block text-sm font-medium text-slate-700">SQL or PySpark Solution</label>
                      <CodeEditor
                        key={`${currentQ.id}-code`}
                        value={answers[currentQ.id]?.code ?? ''}
                        language={(answers[currentQ.id]?.code_language ?? 'sql') as CodeLanguage}
                        disabled={!canEdit}
                        onChange={(code) => updateAnswer(currentQ.id, { code }, 'main')}
                        onLanguageChange={(code_language) => updateAnswer(currentQ.id, { code_language }, 'main')}
                      />
                    </div>
                    <div>
                      <label className="mb-2 block text-sm font-medium text-slate-700">
                        Assumptions &amp; Explanation Notes (optional)
                      </label>
                      <RichTextEditor
                        key={`${currentQ.id}-notes`}
                        value={answers[currentQ.id]?.rich_text_json ?? null}
                        disabled={!canEdit}
                        onChange={({ json, html, plain }) =>
                          updateAnswer(
                            currentQ.id,
                            { rich_text_json: json, rich_text_html: html, rich_text_plain: plain },
                            'main',
                          )
                        }
                      />
                    </div>
                  </>
                )}

                {currentQ.answer_type === 'diagram_plus_text' && (
                  <>
                    <div>
                      <label className="mb-2 block text-sm font-medium text-slate-700">
                        Diagram Canvas (ERD / Star Schema)
                      </label>
                      <Suspense
                        fallback={
                          <div className="space-y-2">
                            <div className="h-[46px] rounded-lg border border-slate-300 bg-surface" />
                            <div className="flex h-[540px] w-full items-center justify-center rounded-lg border border-slate-300 bg-surface dark:bg-[#121212]">
                              <Spinner label="Loading diagram canvas…" />
                            </div>
                          </div>
                        }
                      >
                        <DiagramEditor
                          key={`${currentQ.id}-diagram`}
                          initialScene={answers[currentQ.id]?.diagram_scene ?? null}
                          disabled={!canEdit}
                          onSaveDiagram={(diagram_scene, diagram_png) =>
                            updateAnswer(currentQ.id, { diagram_scene, diagram_png }, 'diagram')
                          }
                        />
                      </Suspense>
                    </div>
                    <div>
                      <label className="mb-2 block text-sm font-medium text-slate-700">
                        Design Explanation &amp; Grain / Key Decisions
                      </label>
                      <RichTextEditor
                        key={`${currentQ.id}-desc`}
                        value={answers[currentQ.id]?.rich_text_json ?? null}
                        disabled={!canEdit}
                        onChange={({ json, html, plain }) =>
                          updateAnswer(
                            currentQ.id,
                            { rich_text_json: json, rich_text_html: html, rich_text_plain: plain },
                            'main',
                          )
                        }
                      />
                    </div>
                  </>
                )}

                {currentQ.answer_type === 'rich_text' && (
                  <div>
                    <label className="mb-2 block text-sm font-medium text-slate-700">Your Answer</label>
                    <RichTextEditor
                      key={`${currentQ.id}-rt`}
                      value={answers[currentQ.id]?.rich_text_json ?? null}
                      disabled={!canEdit}
                      onChange={({ json, html, plain }) =>
                        updateAnswer(
                          currentQ.id,
                          { rich_text_json: json, rich_text_html: html, rich_text_plain: plain },
                          'main',
                        )
                      }
                    />
                  </div>
                )}
              </div>

              <div className="mt-6 flex items-center justify-between border-t border-slate-200 pt-4">
                <Button
                  variant="secondary"
                  disabled={currentIdx <= 0}
                  onClick={() => {
                    const prev = questions[currentIdx - 1];
                    if (prev) void selectQuestion(prev.id);
                  }}
                >
                  ← Previous
                </Button>
                {currentIdx < questions.length - 1 ? (
                  <Button
                    onClick={() => {
                      const next = questions[currentIdx + 1];
                      if (next) void selectQuestion(next.id);
                    }}
                  >
                    Next →
                  </Button>
                ) : (
                  <Button
                    onClick={() => setSubmitModalOpen(true)}
                    disabled={hasPermanentError || Boolean(loadError) || questions.length === 0}
                  >
                    Review &amp; submit →
                  </Button>
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      <Modal
        open={submitModalOpen}
        title="Review & Submit Assessment"
        onClose={() => {
          if (!submitting) setSubmitModalOpen(false);
        }}
      >
        <p className="text-sm text-slate-600">
          You have answered <strong>{answeredCount}</strong> of <strong>{questions.length}</strong> questions. Once
          submitted, you will no longer be able to edit your answers unless an administrator reopens your assessment.
        </p>

        {answeredCount < questions.length && (
          <div className="mt-3">
            <Alert tone="amber">
              Unanswered questions:{' '}
              {questions
                .filter((q) => !isAnswered(answers[q.id]))
                .map((q) => q.id)
                .join(', ')}
            </Alert>
          </div>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setSubmitModalOpen(false)} disabled={submitting}>
            Keep editing
          </Button>
          <Button onClick={handleSubmit} disabled={submitting || hasPermanentError}>
            {submitting ? 'Submitting…' : 'Confirm & submit'}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
