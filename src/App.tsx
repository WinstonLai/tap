import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { HashRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import { errorMessage, supabase } from './lib/supabase';
import LoginPage from './pages/LoginPage';
import ScheduledGate from './pages/candidate/ScheduledGate';
import { Alert, Button, Spinner } from './components/ui';

const WelcomePage = lazy(() => import('./pages/candidate/WelcomePage'));
const SubmittedPage = lazy(() => import('./pages/candidate/SubmittedPage'));
const AssessmentPage = lazy(() => import('./pages/candidate/AssessmentPage'));
const CandidatesPage = lazy(() => import('./pages/admin/CandidatesPage'));
const ReviewPage = lazy(() => import('./pages/admin/ReviewPage'));
const AssessmentsPage = lazy(() => import('./pages/admin/AssessmentsPage'));
const AssessmentDetailPage = lazy(() => import('./pages/admin/AssessmentDetailPage'));

function FullPageMessage({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="max-w-md rounded-xl border border-slate-200 bg-surface p-6 text-center shadow-sm">
        <h1 className="text-lg font-semibold text-slate-800">{title}</h1>
        <p className="mt-2 text-sm text-slate-600">{body}</p>
        {action && <div className="mt-5 flex justify-center gap-2">{action}</div>}
      </div>
    </div>
  );
}

export function RequireAdmin({ children }: { children: ReactNode }) {
  const { role, error, refreshRole, signOut } = useAuth();
  const navigate = useNavigate();
  if (role === 'loading') return <div className="p-8"><Spinner /></div>;
  if (role === 'error') {
    return (
      <FullPageMessage
        title="Could not verify your account"
        body={error || 'Network error while checking permissions.'}
        action={
          <>
            <Button onClick={() => void refreshRole()}>Retry</Button>
            <Button variant="secondary" onClick={() => void signOut()}>Sign out</Button>
          </>
        }
      />
    );
  }
  if (role === 'none') return <Navigate to="/login" replace />;
  if (role !== 'admin') {
    return (
      <FullPageMessage
        title="Admin access required"
        body="Your account does not have administrator permissions."
        action={
          <>
            {role === 'candidate' && (
              <Button onClick={() => navigate('/', { replace: true })}>Return to assessment</Button>
            )}
            <Button variant="secondary" onClick={() => void signOut()}>Sign out</Button>
          </>
        }
      />
    );
  }
  return <>{children}</>;
}

type ServerGateState = {
  key: string;
  state: 'scheduled' | 'open' | 'expired' | 'error';
  message?: string;
};

export function RequireCandidate({
  children,
  allowSubmitted = false,
}: {
  children: ReactNode;
  allowSubmitted?: boolean;
}) {
  const { role, candidate, error, refreshRole, refreshCandidate, signOut } = useAuth();
  const [serverUnlockedKey, setServerUnlockedKey] = useState<string | null>(null);
  const [serverGate, setServerGate] = useState<ServerGateState | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const unlockKey = candidate ? `${candidate.id}:${candidate.access_starts_at ?? ''}` : null;

  const isActiveUnsubmitted = Boolean(
    role === 'candidate' &&
      candidate &&
      candidate.is_active &&
      candidate.status !== 'submitted' &&
      !allowSubmitted,
  );
  const clientExpired = Boolean(
    isActiveUnsubmitted && candidate && Date.parse(candidate.access_expires_at) <= Date.now(),
  );
  const clientBeforeStart = Boolean(
    isActiveUnsubmitted &&
      candidate?.access_starts_at &&
      Date.parse(candidate.access_starts_at) > Date.now(),
  );
  const needsExpiryVerify = clientExpired;
  const needsScheduledVerify = Boolean(
    isActiveUnsubmitted &&
      candidate?.access_starts_at &&
      !clientBeforeStart &&
      !clientExpired &&
      serverUnlockedKey !== unlockKey,
  );
  const verifyKey = candidate
    ? needsExpiryVerify
      ? `exp:${candidate.id}:${candidate.assessment_id}:${candidate.access_expires_at}:${retryNonce}`
      : needsScheduledVerify
        ? `start:${candidate.id}:${candidate.access_starts_at}:${retryNonce}`
        : null
    : null;

  useEffect(() => {
    if (!verifyKey || !candidate) return;
    let active = true;

    (async () => {
      try {
        if (verifyKey.startsWith('start:')) {
          const { data, error: rpcErr } = await supabase.rpc('seconds_until_start');
          if (!active) return;
          if (rpcErr || data === null || data === undefined) {
            setServerGate({
              key: verifyKey,
              state: 'error',
              message: rpcErr ? await errorMessage(rpcErr) : 'Could not verify the scheduled start time.',
            });
            return;
          }
          if (Number(data) > 0) {
            setServerGate({ key: verifyKey, state: 'scheduled' });
          } else {
            if (unlockKey) setServerUnlockedKey(unlockKey);
            setServerGate({ key: verifyKey, state: 'open' });
          }
          return;
        }

        // Verify expiry against server RLS (candidate_has_access()) so a fast client clock cannot
        // prematurely lock out a candidate whose server window is still open.
        const { data: assessRow, error: aErr } = await supabase
          .from('assessments')
          .select('id')
          .eq('id', candidate.assessment_id)
          .maybeSingle();
        if (!active) return;
        if (aErr) {
          setServerGate({ key: verifyKey, state: 'error', message: await errorMessage(aErr) });
          return;
        }
        if (assessRow) {
          setServerGate({ key: verifyKey, state: 'open' });
          return;
        }
        if (candidate.access_starts_at) {
          const { data: secs, error: sErr } = await supabase.rpc('seconds_until_start');
          if (!active) return;
          if (!sErr && secs !== null && secs !== undefined && Number(secs) > 0) {
            setServerGate({ key: verifyKey, state: 'scheduled' });
            return;
          }
        }
        setServerGate({ key: verifyKey, state: 'expired' });
      } catch (e) {
        if (!active) return;
        setServerGate({ key: verifyKey, state: 'error', message: await errorMessage(e) });
      }
    })();

    return () => {
      active = false;
    };
  }, [verifyKey, candidate?.id, candidate?.assessment_id, candidate?.access_starts_at, unlockKey]);

  const handleScheduledUnlocked = useCallback(() => {
    if (unlockKey) setServerUnlockedKey(unlockKey);
    if (verifyKey?.startsWith('exp:')) {
      // Re-verify against the server rather than bypassing expiry if the window already elapsed
      setServerGate(null);
      setRetryNonce((n) => n + 1);
    } else if (verifyKey) {
      setServerGate({ key: verifyKey, state: 'open' });
    }
    void refreshCandidate();
  }, [refreshCandidate, unlockKey, verifyKey]);

  if (role === 'loading') return <div className="p-8"><Spinner /></div>;
  if (role === 'error') {
    return (
      <FullPageMessage
        title="Could not load your assessment"
        body={error || 'Network error while checking your account.'}
        action={
          <>
            <Button onClick={() => void refreshRole()}>Retry</Button>
            <Button variant="secondary" onClick={() => void signOut()}>Sign out</Button>
          </>
        }
      />
    );
  }
  if (role === 'none') return <Navigate to="/login" replace />;
  if (role === 'admin') return <Navigate to="/admin" replace />;
  if (!candidate) return <Navigate to="/login" replace />;

  if (!candidate.is_active) {
    return (
      <FullPageMessage
        title="Access disabled"
        body="Your assessment account has been disabled by an administrator."
        action={<Button variant="secondary" onClick={() => void signOut()}>Sign out</Button>}
      />
    );
  }

  if (candidate.status === 'submitted') {
    if (!allowSubmitted) return <Navigate to="/submitted" replace />;
    return <>{children}</>;
  }

  if (allowSubmitted) {
    // Reopened candidate navigating to /submitted should be sent back to welcome/assessment
    return <Navigate to="/" replace />;
  }

  if (needsExpiryVerify) {
    if (!serverGate || serverGate.key !== verifyKey) {
      return <div className="p-8"><Spinner label="Checking assessment access…" /></div>;
    }
    if (serverGate.state === 'error') {
      return (
        <FullPageMessage
          title="Could not verify your access window"
          body={serverGate.message || 'Network error while checking assessment access.'}
          action={
            <>
              <Button onClick={() => setRetryNonce((n) => n + 1)}>Retry</Button>
              <Button variant="secondary" onClick={() => void signOut()}>Sign out</Button>
            </>
          }
        />
      );
    }
    if (serverGate.state === 'scheduled') {
      return <ScheduledGate onUnlocked={handleScheduledUnlocked} />;
    }
    if (serverGate.state === 'expired') {
      return (
        <FullPageMessage
          title="Access expired"
          body="Your access window for this technical assessment has ended. Please contact the hiring team if you need an extension."
          action={<Button variant="secondary" onClick={() => void signOut()}>Sign out</Button>}
        />
      );
    }
  } else if (clientBeforeStart && serverUnlockedKey !== unlockKey) {
    return <ScheduledGate onUnlocked={handleScheduledUnlocked} />;
  } else if (needsScheduledVerify) {
    if (!serverGate || serverGate.key !== verifyKey) {
      return <div className="p-8"><Spinner label="Checking scheduled start time…" /></div>;
    }
    if (serverGate.state === 'error') {
      return (
        <FullPageMessage
          title="Could not verify your scheduled start time"
          body={serverGate.message || 'Network error while checking the server clock.'}
          action={
            <>
              <Button onClick={() => setRetryNonce((n) => n + 1)}>Retry</Button>
              <Button variant="secondary" onClick={() => void signOut()}>Sign out</Button>
            </>
          }
        />
      );
    }
    if (serverGate.state === 'scheduled') {
      return <ScheduledGate onUnlocked={handleScheduledUnlocked} />;
    }
  }

  return <>{children}</>;
}

function LoginRoute() {
  const { role, candidate, user, error, refreshRole, signOut } = useAuth();
  if (role === 'loading') return <div className="p-8"><Spinner /></div>;
  if (role === 'error') {
    return (
      <div className="mx-auto max-w-md p-8 space-y-3">
        <Alert tone="rose">{error || 'Could not reach Supabase.'}</Alert>
        <div className="flex gap-2">
          <Button onClick={() => void refreshRole()}>Retry</Button>
          <Button variant="secondary" onClick={() => void signOut()}>Sign out</Button>
        </div>
      </div>
    );
  }
  if (role === 'admin') return <Navigate to="/admin" replace />;
  if (role === 'candidate' && candidate) return <Navigate to="/" replace />;
  if (user && role === 'none') {
    return (
      <FullPageMessage
        title="Account not registered"
        body="You signed in successfully, but this account is not registered as a candidate or administrator."
        action={<Button variant="secondary" onClick={() => void signOut()}>Sign out</Button>}
      />
    );
  }
  return <LoginPage />;
}

export function AppRoutes() {
  return (
    <Suspense fallback={<div className="p-8"><Spinner /></div>}>
      <Routes>
        <Route path="/login" element={<LoginRoute />} />
        <Route path="/" element={<RequireCandidate><WelcomePage /></RequireCandidate>} />
        <Route path="/assessment" element={<RequireCandidate><AssessmentPage /></RequireCandidate>} />
        <Route path="/submitted" element={<RequireCandidate allowSubmitted><SubmittedPage /></RequireCandidate>} />
        <Route path="/admin" element={<RequireAdmin><CandidatesPage /></RequireAdmin>} />
        <Route path="/admin/review/:candidateId" element={<RequireAdmin><ReviewPage /></RequireAdmin>} />
        <Route path="/admin/assessments" element={<RequireAdmin><AssessmentsPage /></RequireAdmin>} />
        <Route path="/admin/assessments/:assessmentId" element={<RequireAdmin><AssessmentDetailPage /></RequireAdmin>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}

export default function App() {
  return (
    <HashRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </HashRouter>
  );
}
