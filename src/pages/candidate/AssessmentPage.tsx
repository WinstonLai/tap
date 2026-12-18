import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorMessage, supabase } from '../../lib/supabase';
import { useAuth } from '../../lib/auth';
import type { Answer, AnswerPatch, Assessment, CodeLanguage, Question } from '../../lib/types';
import { formatDateTimeSgt, formatDuration } from '../../lib/format';
import { describeCandidateRpcError } from '../../lib/saveErrors';
import { isAnswered } from '../../lib/marking';
import { createEmptyAnswer } from '../../lib/recovery';
import { useActiveTimer } from '../../lib/useActiveTimer';
import { useAutosave, type AutosaveChannel } from '../../lib/useAutosave';
import { flushAllDiagrams, hasDirtyDiagrams } from '../../lib/diagramFlush';
import CandidateHeader from '../../components/CandidateHeader';
import RichTextEditor from '../../components/RichTextEditor';
import { Alert, Badge, Button, Markdown, Modal, Spinner } from '../../components/ui';

const loadCodeEditor = () => import('../../components/CodeEditor');
const CodeEditor = lazy(loadCodeEditor);
const loadDiagramEditor = () => import('../../components/DiagramEditor');
const DiagramEditor = lazy(loadDiagramEditor);

const WARN_WINDOW_MS = 30 * 60 * 1000;
const CRITICAL_WINDOW_MS = 5 * 60 * 1000;

function formatRemainingWindow(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86_400);
  const hours = Math.floor((totalSec % 86_400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${String(mins).padStart(2, '0')}m`;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, '0')}s`;
  return `${secs}s`;
}

export default function AssessmentPage() {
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
  const [serverExpired, setServerExpired] = useState(false);
  const [recoveredCount, setRecoveredCount] = useState(0);
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [savingExit, setSavingExit] = useState(false);
  const [otherTabOpen, setOtherTabOpen] = useState(false);
  const [remoteConflictDetected, setRemoteConflictDetected] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const switchingRef = useRef(false);
  const expiryRefreshedRef = useRef(false);
  const serverUpdatedAtRef = useRef<Record<string, string | null>>({});
  const serverAnswersRef = useRef<Record<string, Answer>>({});

  const expiresAtMs = candidate ? Date.parse(candidate.access_expires_at) : Number.NaN;
  const remainingMs = Number.isFinite(expiresAtMs) ? expiresAtMs - nowMs : null;

  const canEdit = Boolean(
    candidate &&
      candidate.is_active &&
      candidate.status !== 'submitted' &&
      !assessmentUnavailable &&
      !serverExpired,
  );

  // Reset serverExpired only when the candidate's actual access_expires_at window changes (e.g. admin extension)
  useEffect(() => {
    expiryRefreshedRef.current = false;
    setServerExpired(false);
  }, [expiresAtMs]);

  // Live countdown to access_expires_at (30s cadence normally, 1s cadence within the final hour)
  useEffect(() => {
    if (!Number.isFinite(expiresAtMs)) return;
    setNowMs(Date.now());
    const tickMs = expiresAtMs - Date.now() <= 60 * 60 * 1000 ? 1000 : 30_000;
    const id = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= expiresAtMs && !expiryRefreshedRef.current) {
        expiryRefreshedRef.current = true;
        void refreshCandidate();
      }
    }, tickMs);
    return () => window.clearInterval(id);
  }, [expiresAtMs, remainingMs !== null && remainingMs <= 60 * 60 * 1000, refreshCandidate]);

  const handleServerSaved = useCallback((questionId: string, updatedAt: string, savedPatch: AnswerPatch) => {
    serverUpdatedAtRef.current[questionId] = updatedAt;
    const prev =
      serverAnswersRef.current[questionId] ??
      createEmptyAnswer(candidate?.id ?? '', candidate?.assessment_id ?? '', questionId, updatedAt);
    serverAnswersRef.current[questionId] = { ...prev, ...savedPatch, updated_at: updatedAt };
  }, [candidate?.id, candidate?.assessment_id]);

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
  }, [candidate?.id, candidate?.assessment_id, loadNonce]);

  // Warm lazy editor bundles in the background when this variation includes code or diagram questions.
  useEffect(() => {
    const hasCode = questions.some((q) => q.answer_type === 'code');
    const hasDiagram = questions.some((q) => q.answer_type === 'diagram_plus_text');
    if (!hasCode && !hasDiagram) return;
    const id = window.setTimeout(() => {
      if (hasCode) void loadCodeEditor();
      if (hasDiagram) void loadDiagramEditor();
    }, 250);
    return () => window.clearTimeout(id);
  }, [questions]);

  const currentQ = useMemo(() => questions.find((q) => q.id === activeId) ?? questions[0] ?? null, [questions, activeId]);
  const currentIdx = currentQ ? questions.findIndex((q) => q.id === currentQ.id) : -1;
  const candidateId = candidate?.id;
  const candidateAssessmentId = candidate?.assessment_id;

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

  // Detect duplicate browser tabs open for the same candidate assessment via BroadcastChannel.
  useEffect(() => {
    if (!canEdit || !candidateId || !candidateAssessmentId) return;
    if (typeof BroadcastChannel === 'undefined') return;
    const tabId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const channel = new BroadcastChannel(`h365_active_${candidateId}_${candidateAssessmentId}`);
    const onMessage = (ev: MessageEvent) => {
      const data = ev.data as { type?: string; tabId?: string } | null;
      if (!data || data.tabId === tabId) return;
      if (data.type === 'ping') {
        setOtherTabOpen(true);
        channel.postMessage({ type: 'pong', tabId });
      } else if (data.type === 'pong') {
        setOtherTabOpen(true);
      } else if (data.type === 'bye') {
        setOtherTabOpen(false);
        channel.postMessage({ type: 'ping', tabId });
      }
    };
    channel.addEventListener('message', onMessage);
    channel.postMessage({ type: 'ping', tabId });
    return () => {
      try {
        channel.postMessage({ type: 'bye', tabId });
      } catch {
        // channel may already be closed
      }
      channel.removeEventListener('message', onMessage);
      channel.close();
    };
  }, [canEdit, candidateId, candidateAssessmentId]);

  // Lightweight cross-device check when returning to this tab: detect if another device/session
  // saved newer answers while this tab was away.
  useEffect(() => {
    if (!canEdit || loading || !candidateId) return;
    let checking = false;
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible' || checking || hasUnsavedChanges()) return;
      checking = true;
      void (async () => {
        try {
          const { data, error: checkErr } = await supabase
            .from('answers')
            .select('question_id, updated_at')
            .eq('candidate_id', candidateId);
          if (checkErr || !Array.isArray(data)) return;
          for (const row of data as Array<{ question_id: string; updated_at: string | null }>) {
            if (!row.updated_at) continue;
            const known = serverUpdatedAtRef.current[row.question_id];
            if (!known) {
              setRemoteConflictDetected(true);
              return;
            }
            const srvMs = Date.parse(row.updated_at);
            const knownMs = Date.parse(known);
            if (Number.isFinite(srvMs) && Number.isFinite(knownMs) && srvMs > knownMs + 500) {
              setRemoteConflictDetected(true);
              return;
            }
          }
        } catch {
          // Best-effort check; ignore transient offline errors
        } finally {
          checking = false;
        }
      })();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [canEdit, loading, candidateId, hasUnsavedChanges]);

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
          setActionError('Could not save all answers before leaving the workspace. Please fix any save error or check your connection and try again.');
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
          setActionError('Could not save all answers before signing out. Please resolve the save error or check your connection and try again.');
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
              disabled={!canEdit || hasPermanentError || questions.length === 0 || savingExit || submitting}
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
                const answered = Boolean(answeredById[q.id]);
                const hasError = erroredQuestionIds.has(q.id);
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
                        hasError ? 'bg-rose-500' : answered ? 'bg-emerald-500' : 'bg-slate-300'
                      }`}
                      title={hasError ? 'Save error — action needed' : answered ? 'Answered' : 'Not answered'}
                    />
                  </button>
                );
              })}
            </nav>
          </div>
        </aside>

        {/* Main question editor */}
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
                <Button variant="secondary" size="sm" onClick={() => setOtherTabOpen(false)}>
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
                      <Suspense
                        fallback={
                          <div className="flex h-[358px] w-full items-center justify-center rounded-lg border border-slate-300 bg-surface">
                            <Spinner label="Loading code editor…" />
                          </div>
                        }
                      >
                        <CodeEditor
                          key={`${currentQ.id}-code`}
                          value={answers[currentQ.id]?.code ?? ''}
                          language={(answers[currentQ.id]?.code_language ?? 'sql') as CodeLanguage}
                          disabled={!canEdit}
                          onChange={handleCodeChange}
                          onLanguageChange={handleLanguageChange}
                        />
                      </Suspense>
                    </div>
                    <div>
                      <label className="mb-2 block text-sm font-medium text-slate-700">
                        Assumptions &amp; Explanation Notes (optional)
                      </label>
                      <RichTextEditor
                        key={`${currentQ.id}-notes`}
                        value={answers[currentQ.id]?.rich_text_json ?? null}
                        disabled={!canEdit}
                        onChange={handleRichTextChange}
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
                          saveError={currentDiagramError}
                          isPermanentError={Boolean(currentDiagramError)}
                          onSaveDiagram={handleDiagramSave}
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
                        onChange={handleRichTextChange}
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
                      onChange={handleRichTextChange}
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
                    disabled={!canEdit || hasPermanentError || questions.length === 0 || savingExit || submitting}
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
