import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import CandidateHeader from '../../components/CandidateHeader';
import { Alert, Button, Modal, Spinner } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { createEmptyAnswer } from '../../lib/autosave/answerRecovery';
import { describeCandidateRpcError } from '../../lib/autosave/saveErrors';
import { useActiveTimer } from '../../lib/autosave/useActiveTimer';
import { useAutosave, type AutosaveChannel } from '../../lib/autosave/useAutosave';
import { flushAllDiagrams, hasDirtyDiagrams } from '../../lib/diagram/diagramFlush';
import { formatDateTimeSgt, formatDuration } from '../../lib/format';
import { isAnswered } from '../../lib/scoring/marking';
import { errorMessage, supabase } from '../../lib/supabase';
import type { Answer, AnswerPatch, Assessment, CodeLanguage, Question } from '../../lib/types';
import QuestionAnswerPanel, { useWarmQuestionEditorBundles } from './components/QuestionAnswerPanel';
import QuestionNavigatorSidebar from './components/QuestionNavigatorSidebar';
import {
  CRITICAL_WINDOW_MS,
  formatRemainingWindow,
  useAccessCountdown,
  WARN_WINDOW_MS,
} from './hooks/useAccessCountdown';
import { useMultiTabWarning } from './hooks/useMultiTabWarning';
import { useRemoteConflictCheck } from './hooks/useRemoteConflictCheck';

export default function CandidateWorkspacePage() {
  const { candidate, refreshCandidate, signOut } = useAuth();
  const navigate = useNavigate();

  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [activeId, setActiveId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showForceSignOut, setShowForceSignOut] = useState(false);
  const [loadNonce, setLoadNonce] = useState(0);
  const [assessmentUnavailable, setAssessmentUnavailable] = useState(false);
  const [recoveredCount, setRecoveredCount] = useState(0);
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [savingExit, setSavingExit] = useState(false);

  const switchingRef = useRef(false);
  const serverUpdatedAtRef = useRef<Record<string, string | null>>({});
  const serverAnswersRef = useRef<Record<string, Answer>>({});

  const { remainingMs, serverExpired, setServerExpired } = useAccessCountdown(
    candidate?.access_expires_at,
    refreshCandidate,
  );

  const canEdit = Boolean(
    candidate &&
      candidate.is_active &&
      candidate.status !== 'submitted' &&
      !assessmentUnavailable &&
      !serverExpired,
  );

  const handleServerSaved = useCallback(
    (questionId: string, updatedAt: string, savedPatch: AnswerPatch) => {
      serverUpdatedAtRef.current[questionId] = updatedAt;
      const prev =
        serverAnswersRef.current[questionId] ??
        createEmptyAnswer(candidate?.id ?? '', candidate?.assessment_id ?? '', questionId, updatedAt);
      serverAnswersRef.current[questionId] = { ...prev, ...savedPatch, updated_at: updatedAt };
    },
    [candidate?.id, candidate?.assessment_id],
  );

  const sizeContext = useMemo(
    () => ({
      getAnswers: () => serverAnswersRef.current,
    }),
    [],
  );

  const {
    status: saveStatus,
    errorText: saveError,
    hasPermanentError,
    permanentErrorEntries,
    localBackupWarning,
    hasUnsavedChanges,
    enqueue,
    flushAll,
    recoverLocalEdits,
  } = useAutosave(candidate?.id, candidate?.assessment_id, canEdit, handleServerSaved, sizeContext);

  const { activeSeconds, isPaused, pause } = useActiveTimer({
    enabled: canEdit && !loading,
    initialSeconds: candidate?.active_seconds ?? 0,
    onAccessError: (code) => {
      if (code === 'ASSESSMENT_UNAVAILABLE') {
        setAssessmentUnavailable(true);
      } else {
        if (code === 'ACCESS_EXPIRED') setServerExpired(true);
        void refreshCandidate();
      }
    },
  });

  const candidateId = candidate?.id;
  const candidateAssessmentId = candidate?.assessment_id;
  const { otherTabOpen, dismissOtherTabWarning } = useMultiTabWarning(canEdit, candidateId, candidateAssessmentId);
  const { remoteConflictDetected, setRemoteConflictDetected } = useRemoteConflictCheck(
    canEdit,
    loading,
    candidateId,
    serverUpdatedAtRef,
    hasUnsavedChanges,
  );

  useEffect(() => {
    if (!candidate) return;
    let active = true;
    (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const [aRes, qRes, ansRes] = await Promise.all([
          supabase.from('assessments').select('*').eq('id', candidate.assessment_id).maybeSingle(),
          supabase.from('questions').select('*').eq('assessment_id', candidate.assessment_id).order('sort_order'),
          supabase.from('answers').select('*').eq('candidate_id', candidate.id),
        ]);
        if (!active) return;
        if (aRes.error || qRes.error || ansRes.error) {
          setLoadError(await errorMessage(aRes.error ?? qRes.error ?? ansRes.error));
          return;
        }
        const assessmentData = (aRes.data as Assessment | null) ?? null;
        const qList = (qRes.data ?? []) as Question[];
        const unavailable = !assessmentData || qList.length === 0;
        const serverMap: Record<string, Answer> = {};
        const updatedAtMap: Record<string, string | null> = {};
        for (const row of (ansRes.data ?? []) as Answer[]) {
          serverMap[row.question_id] = row;
          updatedAtMap[row.question_id] = row.updated_at ?? null;
        }
        serverUpdatedAtRef.current = updatedAtMap;
        serverAnswersRef.current = { ...serverMap };
        setRemoteConflictDetected(false);
        // Only recover & enqueue local edits when the variation is actually open to avoid doomed RLS writes
        const { merged, recoveredCount: rec } = unavailable
          ? { merged: serverMap, recoveredCount: 0 }
          : recoverLocalEdits(serverMap);
        setAssessment(assessmentData);
        setQuestions(qList);
        setAnswers(merged);
        setRecoveredCount(rec);
        setAssessmentUnavailable(unavailable);
        if (qList.length && !activeId) setActiveId(qList[0].id);
      } catch (e) {
        if (active) setLoadError(await errorMessage(e));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidate?.id, candidate?.assessment_id, loadNonce]);

  useWarmQuestionEditorBundles(questions);

  const currentQ = useMemo(
    () => questions.find((q) => q.id === activeId) ?? questions[0] ?? null,
    [questions, activeId],
  );
  const currentIdx = currentQ ? questions.findIndex((q) => q.id === currentQ.id) : -1;

  const updateAnswer = useCallback(
    (questionId: string, patch: AnswerPatch, channel: AutosaveChannel = 'rich_text') => {
      if (!candidateId || !candidateAssessmentId) return;
      setAnswers((prev) => {
        const existing: Answer =
          prev[questionId] ?? createEmptyAnswer(candidateId, candidateAssessmentId, questionId);
        return {
          ...prev,
          [questionId]: { ...existing, ...patch },
        };
      });
      enqueue(questionId, patch, channel, 800, serverUpdatedAtRef.current[questionId] ?? null);
    },
    [candidateId, candidateAssessmentId, enqueue],
  );

  const currentQId = currentQ?.id ?? '';
  const handleCodeChange = useCallback(
    (code: string) => {
      if (currentQId) updateAnswer(currentQId, { code }, 'code');
    },
    [currentQId, updateAnswer],
  );
  const handleLanguageChange = useCallback(
    (code_language: CodeLanguage) => {
      if (currentQId) updateAnswer(currentQId, { code_language }, 'code');
    },
    [currentQId, updateAnswer],
  );
  const handleRichTextChange = useCallback(
    ({ json }: { json: Answer['rich_text_json'] }) => {
      if (currentQId) updateAnswer(currentQId, { rich_text_json: json }, 'rich_text');
    },
    [currentQId, updateAnswer],
  );
  const handleDiagramSave = useCallback(
    (diagram_scene: Answer['diagram_scene']) => {
      if (currentQId) updateAnswer(currentQId, { diagram_scene }, 'diagram');
    },
    [currentQId, updateAnswer],
  );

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
    setActionError(null);
    setShowForceSignOut(false);
    try {
      if (canEdit) {
        await flushAllDiagrams();
        const res = await flushAll();
        if (!res.ok) {
          setActionError(
            'Could not save all answers before leaving the workspace. Please fix any save error or check your connection and try again.',
          );
          return;
        }
        await pause();
      }
      await refreshCandidate();
      navigate('/');
    } catch (e) {
      setActionError(await errorMessage(e));
    } finally {
      setSavingExit(false);
    }
  };

  const handleSaveAndExit = async () => {
    setSavingExit(true);
    setActionError(null);
    setShowForceSignOut(false);
    try {
      if (canEdit) {
        await flushAllDiagrams();
        const res = await flushAll();
        if (!res.ok) {
          setActionError(
            'Could not save all answers before signing out. Please resolve the save error or check your connection and try again.',
          );
          setShowForceSignOut(true);
          return;
        }
        await pause();
      }
      await signOut();
    } catch (e) {
      setActionError(await errorMessage(e));
      setShowForceSignOut(true);
    } finally {
      setSavingExit(false);
    }
  };

  const handleSubmit = async () => {
    if (hasPermanentError || submitting || !canEdit) return;
    setSubmitting(true);
    setActionError(null);
    setShowForceSignOut(false);
    try {
      await flushAllDiagrams();
      const res = await flushAll();
      if (!res.ok) {
        setActionError(
          res.hasPermanentError
            ? 'Submission blocked: one or more answers exceed the size limit or failed validation. Please fix the highlighted issue and try again.'
            : 'Submission blocked: could not save all answers to the server. Please check your connection and try again.',
        );
        setSubmitModalOpen(false);
        return;
      }
      const { error } = await supabase.rpc('submit_assessment');
      if (error) {
        const rawMsg = await errorMessage(error);
        setActionError(describeCandidateRpcError(rawMsg));
        setSubmitModalOpen(false);
        if (/ASSESSMENT_UNAVAILABLE/i.test(rawMsg)) {
          setAssessmentUnavailable(true);
        } else if (/ACCESS_EXPIRED|ACCESS_NOT_STARTED/i.test(rawMsg)) {
          if (/ACCESS_EXPIRED/i.test(rawMsg)) setServerExpired(true);
          void refreshCandidate();
        }
        return;
      }
      await refreshCandidate();
      navigate('/submitted', { replace: true });
    } catch (e) {
      const rawMsg = await errorMessage(e);
      setActionError(describeCandidateRpcError(rawMsg));
      setSubmitModalOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const { answeredById, answeredCount, unansweredIds } = useMemo(() => {
    const map: Record<string, boolean> = {};
    const missing: string[] = [];
    let count = 0;
    for (const q of questions) {
      const ok = isAnswered(answers[q.id]);
      map[q.id] = ok;
      if (ok) count += 1;
      else missing.push(q.id);
    }
    return { answeredById: map, answeredCount: count, unansweredIds: missing };
  }, [questions, answers]);

  const totalMarks = useMemo(() => questions.reduce((n, q) => n + Number(q.max_score), 0), [questions]);
  const erroredQuestionIds = useMemo(
    () => new Set(permanentErrorEntries.map((e) => e.questionId)),
    [permanentErrorEntries],
  );
  const firstErrorEntry = permanentErrorEntries[0] ?? null;
  const currentDiagramError = useMemo(
    () =>
      permanentErrorEntries.find((e) => e.questionId === currentQ?.id && e.channel === 'diagram')?.message ?? null,
    [permanentErrorEntries, currentQ?.id],
  );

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

  if (loadError && questions.length === 0) {
    return (
      <div className="min-h-screen">
        <CandidateHeader
          right={
            <Button variant="secondary" size="sm" className="h-8 whitespace-nowrap" onClick={() => void signOut()}>
              Sign out
            </Button>
          }
        />
        <main className="mx-auto max-w-xl px-4 py-16">
          <div className="rounded-xl border border-rose-200 bg-surface p-8 text-center shadow-sm">
            <h1 className="text-xl font-bold text-slate-800">Could not load your assessment</h1>
            <p className="mt-2 text-sm text-slate-600">{loadError}</p>
            <div className="mt-6 flex justify-center gap-2">
              <Button onClick={() => setLoadNonce((n) => n + 1)}>Retry</Button>
              <Button variant="secondary" onClick={() => void signOut()}>
                Sign out
              </Button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  if (assessmentUnavailable) {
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
          <div className="rounded-xl border border-amber-200 bg-surface p-8 text-center shadow-sm">
            <h1 className="text-xl font-bold text-slate-800">Assessment Currently Unavailable</h1>
            <p className="mt-2 text-sm text-slate-600">
              This assessment variation is not currently open (it may have been archived or paused by an administrator).
              Any answers you already saved remain safely stored. Please contact the hiring team for assistance.
            </p>
            <div className="mt-6 flex justify-center gap-2">
              <Button variant="secondary" onClick={() => window.location.reload()}>
                Check again
              </Button>
              <Button variant="secondary" onClick={() => signOut()}>
                Sign out
              </Button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  const deadlineChipTone =
    serverExpired || (remainingMs !== null && remainingMs <= CRITICAL_WINDOW_MS)
      ? 'border-rose-300 bg-rose-50 text-rose-800 dark:text-rose-300'
      : remainingMs !== null && remainingMs <= WARN_WINDOW_MS
        ? 'border-amber-300 bg-amber-50 text-amber-900 dark:text-amber-300'
        : 'border-slate-200 bg-slate-50 text-slate-700';

  const showSaveErrorBanner = Boolean(saveError && (hasPermanentError || !actionError));
  const stickyHeaderBanner =
    serverExpired || actionError || showSaveErrorBanner || localBackupWarning ? (
      <>
        {serverExpired && (
          <Alert tone="rose">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                Your assessment access window has expired on the server. Editing and submission are now closed;
                previously saved answers remain recorded.
              </span>
              <Button variant="secondary" size="sm" onClick={() => void signOut()}>
                Sign out
              </Button>
            </div>
          </Alert>
        )}
        {actionError && (
          <Alert tone="rose">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{actionError}</span>
              <div className="flex items-center gap-2">
                {showForceSignOut && (
                  <Button variant="danger" size="sm" onClick={() => void signOut()}>
                    Sign out without saving
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setActionError(null);
                    setShowForceSignOut(false);
                  }}
                >
                  Dismiss
                </Button>
              </div>
            </div>
          </Alert>
        )}
        {showSaveErrorBanner && (
          <Alert tone={hasPermanentError ? 'rose' : 'amber'}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{saveError}</span>
              {hasPermanentError && firstErrorEntry && firstErrorEntry.questionId !== currentQ?.id && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void selectQuestion(firstErrorEntry.questionId)}
                >
                  Go to {firstErrorEntry.questionId}
                </Button>
              )}
            </div>
          </Alert>
        )}
        {localBackupWarning && (
          <Alert tone="amber">
            Browser local backup storage is full for a large answer — please keep this tab open until all changes finish
            saving.
          </Alert>
        )}
      </>
    ) : null;

  const submitDisabled = !canEdit || hasPermanentError || questions.length === 0 || savingExit || submitting;

  return (
    <div className="min-h-screen">
      <CandidateHeader
        subtitle={assessment?.cycle_name}
        banner={stickyHeaderBanner}
        right={
          <>
            {remainingMs !== null && candidate && (
              <span
                className={`inline-flex h-8 items-center whitespace-nowrap rounded-lg border px-2.5 font-mono text-xs font-medium ${deadlineChipTone}`}
                title={`Access closes at ${formatDateTimeSgt(candidate.access_expires_at)}`}
              >
                {!serverExpired && remainingMs > 0 ? `Closes in ${formatRemainingWindow(remainingMs)}` : 'Access closed'}
              </span>
            )}
            <span className="hidden h-8 items-center whitespace-nowrap rounded-lg border border-slate-200 bg-slate-50 px-2.5 font-mono text-xs text-slate-700 sm:inline-flex">
              {isPaused ? 'Paused' : 'Active'}: {formatDuration(activeSeconds)}
            </span>
            {saveStatus === 'permanent_error' && firstErrorEntry ? (
              <button
                type="button"
                onClick={() => void selectQuestion(firstErrorEntry.questionId)}
                title={saveError ?? 'Action needed to save'}
                className={`inline-flex h-8 cursor-pointer items-center whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium transition hover:opacity-90 ${saveChipTone}`}
              >
                {saveLabel}
              </button>
            ) : (
              <span
                title={saveError ?? undefined}
                className={`inline-flex h-8 items-center whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium ${saveChipTone}`}
              >
                {saveLabel}
              </span>
            )}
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
              disabled={savingExit || submitting}
            >
              {savingExit ? 'Saving…' : 'Save & exit'}
            </Button>
            <Button
              size="sm"
              className="h-8 whitespace-nowrap"
              onClick={() => setSubmitModalOpen(true)}
              disabled={submitDisabled}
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
        <QuestionNavigatorSidebar
          questions={questions}
          answeredCount={answeredCount}
          answeredById={answeredById}
          erroredQuestionIds={erroredQuestionIds}
          currentQuestionId={currentQ?.id}
          onSelectQuestion={(qid) => void selectQuestion(qid)}
        />

        <main className="space-y-4">
          {!serverExpired && remainingMs !== null && remainingMs > 0 && remainingMs <= WARN_WINDOW_MS && candidate && (
            <Alert tone={remainingMs <= CRITICAL_WINDOW_MS ? 'rose' : 'amber'}>
              Your access window closes in <strong>{formatRemainingWindow(remainingMs)}</strong> (
              {formatDateTimeSgt(candidate.access_expires_at)}). Please review and submit your assessment before access
              expires.
            </Alert>
          )}
          {otherTabOpen && (
            <Alert tone="amber">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  This assessment appears to be open in another browser tab. Keep only one tab open while editing to
                  avoid overwriting changes.
                </span>
                <Button variant="secondary" size="sm" onClick={dismissOtherTabWarning}>
                  Dismiss
                </Button>
              </div>
            </Alert>
          )}
          {remoteConflictDetected && (
            <Alert tone="amber">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Newer answers were saved from another device or session. Reload to sync the latest version before
                  continuing.
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    onClick={() => {
                      setRemoteConflictDetected(false);
                      setLoadNonce((n) => n + 1);
                    }}
                  >
                    Reload latest
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => setRemoteConflictDetected(false)}>
                    Dismiss
                  </Button>
                </div>
              </div>
            </Alert>
          )}
          {recoveredCount > 0 && (
            <Alert tone="sky">
              Recovered {recoveredCount} unsynced local edit{recoveredCount === 1 ? '' : 's'} from this browser and
              queued them to save.
            </Alert>
          )}

          {currentQ && (
            <QuestionAnswerPanel
              question={currentQ}
              questionIndex={currentIdx}
              totalQuestions={questions.length}
              answer={answers[currentQ.id]}
              canEdit={canEdit}
              diagramError={currentDiagramError}
              submitDisabled={submitDisabled}
              onCodeChange={handleCodeChange}
              onLanguageChange={handleLanguageChange}
              onRichTextChange={handleRichTextChange}
              onDiagramSave={handleDiagramSave}
              onPrevious={() => {
                const prev = questions[currentIdx - 1];
                if (prev) void selectQuestion(prev.id);
              }}
              onNext={() => {
                const next = questions[currentIdx + 1];
                if (next) void selectQuestion(next.id);
              }}
              onOpenSubmitModal={() => setSubmitModalOpen(true)}
            />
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

        {unansweredIds.length > 0 && (
          <div className="mt-3">
            <Alert tone="amber">Unanswered questions: {unansweredIds.join(', ')}</Alert>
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
