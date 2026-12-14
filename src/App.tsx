import { lazy, Suspense, useCallback, useState, type ReactNode } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import LoginPage from './pages/LoginPage';
import WelcomePage from './pages/candidate/WelcomePage';
import ScheduledGate from './pages/candidate/ScheduledGate';
import SubmittedPage from './pages/candidate/SubmittedPage';
import { Alert, Button, Spinner } from './components/ui';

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
  if (role === 'loading') return <div className="p-8"><Spinner /></div>;
  if (role === 'error') {
    return (
      <FullPageMessage
        title="Could not verify your account"
        body={error || 'Network error while checking permissions.'}
        action={<Button onClick={() => void refreshRole()}>Retry</Button>}
      />
    );
  }
  if (role === 'none') return <Navigate to="/login" replace />;
  if (role !== 'admin') {
    return (
      <FullPageMessage
        title="Admin access required"
        body="Your account does not have administrator permissions."
        action={<Button variant="secondary" onClick={() => void signOut()}>Sign out</Button>}
      />
    );
  }
  return <>{children}</>;
}

export function RequireCandidate({
  children,
  allowSubmitted = false,
}: {
  children: ReactNode;
  allowSubmitted?: boolean;
}) {
  const { role, candidate, error, refreshRole, refreshCandidate, signOut } = useAuth();
  const [serverUnlockedKey, setServerUnlockedKey] = useState<string | null>(null);
  const unlockKey = candidate ? `${candidate.id}:${candidate.access_starts_at ?? ''}` : null;

  const handleScheduledUnlocked = useCallback(() => {
    if (unlockKey) setServerUnlockedKey(unlockKey);
    void refreshCandidate();
  }, [refreshCandidate, unlockKey]);

  if (role === 'loading') return <div className="p-8"><Spinner /></div>;
  if (role === 'error') {
    return (
      <FullPageMessage
        title="Could not load your assessment"
        body={error || 'Network error while checking your account.'}
        action={<Button onClick={() => void refreshRole()}>Retry</Button>}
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

  if (Date.parse(candidate.access_expires_at) <= Date.now()) {
    return (
      <FullPageMessage
        title="Access expired"
        body="Your access window for this technical assessment has ended. Please contact the hiring team if you need an extension."
        action={<Button variant="secondary" onClick={() => void signOut()}>Sign out</Button>}
      />
    );
  }

  if (
    candidate.access_starts_at &&
    Date.parse(candidate.access_starts_at) > Date.now() &&
    serverUnlockedKey !== unlockKey
  ) {
    return <ScheduledGate onUnlocked={handleScheduledUnlocked} />;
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
        <Button onClick={() => void refreshRole()}>Retry</Button>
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
