import { lazy, Suspense } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Spinner } from './components/ui';
import { AuthProvider } from './lib/auth';
import { LoginRoute, RequireAdmin, RequireCandidate } from './routes/RouteGuards';

export { RequireAdmin, RequireCandidate };

const WelcomePage = lazy(() => import('./pages/candidate/WelcomePage'));
const SubmittedPage = lazy(() => import('./pages/candidate/SubmittedPage'));
const CandidateWorkspacePage = lazy(() => import('./pages/candidate/CandidateWorkspacePage'));
const CandidatesPage = lazy(() => import('./pages/admin/CandidatesPage'));
const CandidateReviewPage = lazy(() => import('./pages/admin/CandidateReviewPage'));
const AssessmentsPage = lazy(() => import('./pages/admin/AssessmentsPage'));
const AssessmentDetailPage = lazy(() => import('./pages/admin/AssessmentDetailPage'));

export function AppRoutes() {
  return (
    <Suspense fallback={<div className="p-8"><Spinner /></div>}>
      <Routes>
        <Route path="/login" element={<LoginRoute />} />
        <Route path="/" element={<RequireCandidate><WelcomePage /></RequireCandidate>} />
        <Route path="/assessment" element={<RequireCandidate><CandidateWorkspacePage /></RequireCandidate>} />
        <Route path="/submitted" element={<RequireCandidate allowSubmitted><SubmittedPage /></RequireCandidate>} />
        <Route path="/admin" element={<RequireAdmin><CandidatesPage /></RequireAdmin>} />
        <Route path="/admin/review/:candidateId" element={<RequireAdmin><CandidateReviewPage /></RequireAdmin>} />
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
