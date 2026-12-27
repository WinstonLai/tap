import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AdminHeader from '../../components/AdminHeader';
import { Alert, Button, ConfirmModal, Spinner } from '../../components/ui';
import { formatDateTimeSgt, isExpired } from '../../lib/format';
import { fetchAllRows } from '../../lib/paginate';
import { autoScoreSubmittedCandidates } from '../../lib/scoring/batchAutoScore';
import { buildSummaryCsv, rankSummary } from '../../lib/scoring/candidateRanking';
import { errorMessage, supabase } from '../../lib/supabase';
import type { Assessment, Candidate, Mark, Question } from '../../lib/types';
import AddCandidateModal from './components/AddCandidateModal';
import CandidatesTable from './components/CandidatesTable';
import CredentialsModal, { type IssuedCredentials } from './components/CredentialsModal';
import EditAccessWindowModal from './components/EditAccessWindowModal';
import ReopenCandidateModal from './components/ReopenCandidateModal';

export default function CandidatesPage() {
  const navigate = useNavigate();

  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [filterAssessmentId, setFilterAssessmentId] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);

  // Modals
  const [addOpen, setAddOpen] = useState(false);
  const [credentials, setCredentials] = useState<IssuedCredentials | null>(null);
  const [editAccessTarget, setEditAccessTarget] = useState<Candidate | null>(null);
  const [resetTarget, setResetTarget] = useState<Candidate | null>(null);
  const [resetExtendExpiry, setResetExtendExpiry] = useState(false);
  const [toggleDisableTarget, setToggleDisableTarget] = useState<Candidate | null>(null);
  const [reopenTarget, setReopenTarget] = useState<Candidate | null>(null);
  const [closeOutTarget, setCloseOutTarget] = useState<Candidate | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Candidate | null>(null);
  const [modalBusy, setModalBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [aRows, cRows, qRows, mRows] = await Promise.all([
        fetchAllRows<Assessment>((from, to) =>
          supabase
            .from('assessments')
            .select('*')
            .order('created_at', { ascending: false })
            .order('id', { ascending: true })
            .range(from, to),
        ),
        fetchAllRows<Candidate>((from, to) =>
          supabase
            .from('candidates')
            .select('*')
            .order('created_at', { ascending: false })
            .order('id', { ascending: true })
            .range(from, to),
        ),
        fetchAllRows<Question>((from, to) =>
          supabase
            .from('questions')
            .select('*')
            .order('assessment_id')
            .order('sort_order')
            .order('id', { ascending: true })
            .range(from, to),
        ),
        fetchAllRows<Mark>((from, to) =>
          supabase.from('marks').select('*').order('candidate_id').order('question_id').range(from, to),
        ),
      ]);
      setAssessments(aRows);
      setCandidates(cRows);
      setQuestions(qRows);
      setMarks(mRows);
    } catch (e) {
      setError(await errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
    // Warm up the Edge Function in the background
    void supabase.functions.invoke('admin-candidates', { body: { action: 'ping' } });
  }, [loadAll]);

  const assessmentsById = useMemo(
    () => Object.fromEntries(assessments.map((a) => [a.id, a])),
    [assessments],
  );
  const publishedAssessments = useMemo(
    () => assessments.filter((a) => a.status === 'published'),
    [assessments],
  );

  const questionsByAssessment = useMemo(() => {
    const map: Record<string, Question[]> = {};
    for (const q of questions) {
      (map[q.assessment_id] ??= []).push(q);
    }
    return map;
  }, [questions]);

  const marksByCandidate = useMemo(() => {
    const map: Record<string, Record<string, Mark>> = {};
    for (const m of marks) {
      (map[m.candidate_id] ??= {})[m.question_id] = m;
    }
    return map;
  }, [marks]);

  const candidateCountByAssessment = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const c of candidates) {
      counts[c.assessment_id] = (counts[c.assessment_id] ?? 0) + 1;
    }
    return counts;
  }, [candidates]);

  const filteredCandidates = useMemo(
    () =>
      filterAssessmentId === 'all'
        ? candidates
        : candidates.filter((c) => c.assessment_id === filterAssessmentId),
    [candidates, filterAssessmentId],
  );

  const summary = useMemo(
    () => rankSummary(filteredCandidates, questionsByAssessment, marksByCandidate, assessmentsById),
    [filteredCandidates, questionsByAssessment, marksByCandidate, assessmentsById],
  );

  const openResetPasswordModal = (c: Candidate) => {
    setModalError(null);
    setResetTarget(c);
    setResetExtendExpiry(false);
  };

  const handleConfirmResetPassword = async () => {
    if (!resetTarget) return;
    setModalBusy(true);
    setError(null);
    try {
      const canExtend = isExpired(resetTarget.access_expires_at) && resetTarget.status !== 'submitted';
      const newExpiry =
        canExtend && resetExtendExpiry ? new Date(Date.now() + 3 * 86_400_000).toISOString() : undefined;
      const { data, error: fnErr } = await supabase.functions.invoke('admin-candidates', {
        body: {
          action: 'reset_password',
          candidate_id: resetTarget.id,
          ...(newExpiry ? { access_expires_at: newExpiry } : {}),
        },
      });
      if (fnErr || !data?.candidate) {
        const msg = await errorMessage(fnErr ?? data?.error);
        setModalError(msg);
        setError(msg);
        return;
      }
      const updated = data.candidate as Candidate;
      setCandidates((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      setResetTarget(null);
      setModalError(null);
      setCredentials({
        candidate: updated,
        password: data.password as string,
        isNew: false,
        assessment: assessmentsById[updated.assessment_id],
      });
    } catch (err) {
      const msg = await errorMessage(err);
      setModalError(msg);
      setError(msg);
    } finally {
      setModalBusy(false);
    }
  };

  const applyToggleActive = async (c: Candidate) => {
    setModalBusy(true);
    setModalError(null);
    setError(null);
    try {
      const { data, error: updErr } = await supabase
        .from('candidates')
        .update({ is_active: !c.is_active })
        .eq('id', c.id)
        .select()
        .single();
      if (updErr) {
        const msg = await errorMessage(updErr);
        setModalError(msg);
        setError(msg);
        return;
      }
      setCandidates((prev) => prev.map((x) => (x.id === c.id ? (data as Candidate) : x)));
      setToggleDisableTarget(null);
    } catch (err) {
      const msg = await errorMessage(err);
      setModalError(msg);
      setError(msg);
    } finally {
      setModalBusy(false);
    }
  };

  const handleToggleActive = (c: Candidate) => {
    setModalError(null);
    if (c.is_active) {
      setToggleDisableTarget(c);
    } else {
      void applyToggleActive(c);
    }
  };

  const handleConfirmCloseOut = async () => {
    if (!closeOutTarget) return;
    setModalBusy(true);
    setModalError(null);
    setError(null);
    try {
      const { data, error: rpcErr } = await supabase.rpc('admin_close_submission', {
        p_candidate_id: closeOutTarget.id,
      });
      if (rpcErr || !data) {
        const msg = await errorMessage(rpcErr ?? 'Failed to close out candidate submission');
        setModalError(msg);
        setError(msg);
        return;
      }
      const updated = data as Candidate;
      setCandidates((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      setCloseOutTarget(null);
    } catch (err) {
      const msg = await errorMessage(err);
      setModalError(msg);
      setError(msg);
    } finally {
      setModalBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setModalBusy(true);
    setModalError(null);
    setError(null);
    try {
      const { error: fnErr } = await supabase.functions.invoke('admin-candidates', {
        body: { action: 'delete', candidate_id: deleteTarget.id },
      });
      if (fnErr) {
        const msg = await errorMessage(fnErr);
        setModalError(msg);
        setError(msg);
        return;
      }
      setCandidates((prev) => prev.filter((x) => x.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch (err) {
      const msg = await errorMessage(err);
      setModalError(msg);
      setError(msg);
    } finally {
      setModalBusy(false);
    }
  };

  const handleAutoScoreSubmitted = async () => {
    const submitted = filteredCandidates.filter((c) => c.status === 'submitted');
    if (!submitted.length) return;
    setError(null);
    try {
      await autoScoreSubmittedCandidates(submitted, setBusyMsg);
      await loadAll();
    } catch (e) {
      setError(await errorMessage(e));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleExportCsv = async () => {
    setError(null);
    try {
      const { saveAs } = await import('file-saver');
      const csv = buildSummaryCsv(filteredCandidates, questionsByAssessment, marksByCandidate, assessmentsById);
      const label = filterAssessmentId === 'all' ? 'all-batches' : assessmentsById[filterAssessmentId]?.slug ?? 'batch';
      saveAs(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `healthy365-summary-${label}.csv`);
    } catch (e) {
      setError(await errorMessage(e));
    }
  };

  const handleExportWord = async () => {
    setBusyMsg('Building Summary Word report…');
    setError(null);
    try {
      const [{ buildSummaryReportBlob }, { saveAs }] = await Promise.all([
        import('../../lib/scoring/exportDocx'),
        import('file-saver'),
      ]);
      const activeA = filterAssessmentId === 'all' ? null : assessmentsById[filterAssessmentId];
      const title = activeA
        ? `${activeA.cycle_name} — ${activeA.title}`
        : 'Healthy 365 Tech Assessment — All Batches Summary';
      const blob = await buildSummaryReportBlob(
        title,
        filteredCandidates,
        questionsByAssessment,
        marksByCandidate,
        assessmentsById,
      );
      saveAs(blob, `healthy365-summary-${activeA?.slug ?? 'all'}.docx`);
    } catch (e) {
      setError(await errorMessage(e));
    } finally {
      setBusyMsg(null);
    }
  };

  return (
    <div className="min-h-screen">
      <AdminHeader />
      <main className="mx-auto max-w-7xl px-4 py-6">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-800">Candidates</h1>
            <p className="mt-1 text-sm text-slate-500">
              Issue batch-assigned accounts, manage scheduled access windows, auto-score, and export reports.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={handleAutoScoreSubmitted} disabled={Boolean(busyMsg)}>
              Auto-score submitted
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleExportCsv()}
              disabled={!filteredCandidates.length}
            >
              Summary CSV
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={handleExportWord}
              disabled={!filteredCandidates.length || Boolean(busyMsg)}
            >
              Summary Word
            </Button>
            <Button onClick={() => setAddOpen(true)}>+ Add candidate</Button>
          </div>
        </div>

        {error && <div className="mb-4"><Alert tone="rose">{error}</Alert></div>}
        {busyMsg && <div className="mb-4"><Alert tone="sky">{busyMsg}</Alert></div>}

        {!loading && publishedAssessments.length === 0 && (
          <div className="mb-4">
            <Alert tone="amber">
              No published assessment variations yet. Open{' '}
              <Link to="/admin/assessments" className="font-semibold underline">
                Assessments &amp; AI Studio
              </Link>{' '}
              to generate and publish a Healthy 365 variation before adding candidates.
            </Alert>
          </div>
        )}

        {/* Cycle / Variation filter bar */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-surface px-4 py-3 shadow-sm">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label htmlFor="variationFilter" className="font-medium text-slate-700">
              Filter by batch / variation:
            </label>
            <select
              id="variationFilter"
              value={filterAssessmentId}
              onChange={(e) => setFilterAssessmentId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-800"
            >
              <option value="all">All variations ({candidates.length} candidates)</option>
              {assessments.map((a) => {
                const cnt = candidateCountByAssessment[a.id] ?? 0;
                return (
                  <option key={a.id} value={a.id}>
                    [{a.cycle_name}] {a.title} ({a.status}, {cnt})
                  </option>
                );
              })}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
            {summary.isCrossVariation && (
              <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-amber-900 dark:text-amber-300">
                Filter to one variation to view rankings
              </span>
            )}
            <span>
              Showing {summary.rows.length} candidate{summary.rows.length === 1 ? '' : 's'}
            </span>
          </div>
        </div>

        {loading ? (
          <Spinner label="Loading candidates…" />
        ) : (
          <CandidatesTable
            rows={summary.rows}
            isCrossVariation={summary.isCrossVariation}
            onReview={(id) => navigate(`/admin/review/${id}`)}
            onResetPassword={openResetPasswordModal}
            onEditAccess={setEditAccessTarget}
            onCloseOut={(c) => {
              setModalError(null);
              setCloseOutTarget(c);
            }}
            onToggleActive={handleToggleActive}
            onReopen={setReopenTarget}
            onDelete={(c) => {
              setModalError(null);
              setDeleteTarget(c);
            }}
          />
        )}
      </main>

      <AddCandidateModal
        open={addOpen}
        publishedAssessments={publishedAssessments}
        onClose={() => setAddOpen(false)}
        onCreated={(created, password) => {
          setError(null);
          setCandidates((prev) => [created, ...prev]);
          setAddOpen(false);
          setCredentials({
            candidate: created,
            password,
            isNew: true,
            assessment: assessmentsById[created.assessment_id],
          });
        }}
      />

      <EditAccessWindowModal
        target={editAccessTarget}
        onClose={() => setEditAccessTarget(null)}
        onSaved={(updated) => {
          setCandidates((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
          setEditAccessTarget(null);
        }}
      />

      <ConfirmModal
        open={Boolean(resetTarget)}
        title="Issue New Password"
        message={
          resetTarget
            ? `Issue a new password for ${resetTarget.full_name || resetTarget.email}? Their previous password will stop working immediately.`
            : undefined
        }
        confirmLabel="Issue new password"
        busy={modalBusy}
        onConfirm={() => void handleConfirmResetPassword()}
        onCancel={() => {
          setModalError(null);
          setResetTarget(null);
        }}
      >
        {modalError && <Alert tone="rose">{modalError}</Alert>}
        {resetTarget && isExpired(resetTarget.access_expires_at) && resetTarget.status !== 'submitted' && (
          <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:text-amber-300">
            <p>
              This candidate’s access expired on{' '}
              <strong>{formatDateTimeSgt(resetTarget.access_expires_at)}</strong>.
            </p>
            <label className="flex items-start gap-2 font-medium">
              <input
                type="checkbox"
                checked={resetExtendExpiry}
                onChange={(e) => setResetExtendExpiry(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Also extend access expiry by 3 days (until{' '}
                {formatDateTimeSgt(new Date(Date.now() + 3 * 86_400_000).toISOString())})
              </span>
            </label>
          </div>
        )}
      </ConfirmModal>

      <ConfirmModal
        open={Boolean(closeOutTarget)}
        title="Close Out & Submit Assessment"
        message={
          closeOutTarget
            ? `Mark ${closeOutTarget.full_name || closeOutTarget.email} as submitted using their saved answers? Active time will be banked up to their expiry window and submitted time will be capped at their access deadline so they can be auto-scored and ranked.`
            : undefined
        }
        confirmLabel="Close out & submit"
        busy={modalBusy}
        onConfirm={() => void handleConfirmCloseOut()}
        onCancel={() => {
          setModalError(null);
          setCloseOutTarget(null);
        }}
      >
        {modalError && <Alert tone="rose">{modalError}</Alert>}
      </ConfirmModal>

      <ConfirmModal
        open={Boolean(toggleDisableTarget)}
        title="Disable Candidate"
        message={
          toggleDisableTarget
            ? `Disable ${toggleDisableTarget.full_name || toggleDisableTarget.email}? They will be blocked from signing in or saving answers immediately.`
            : undefined
        }
        confirmLabel="Disable candidate"
        confirmVariant="danger"
        busy={modalBusy}
        onConfirm={() => toggleDisableTarget && void applyToggleActive(toggleDisableTarget)}
        onCancel={() => {
          setModalError(null);
          setToggleDisableTarget(null);
        }}
      >
        {modalError && <Alert tone="rose">{modalError}</Alert>}
      </ConfirmModal>

      <ReopenCandidateModal
        target={reopenTarget}
        onClose={() => setReopenTarget(null)}
        onReopened={({ updated, clearedAutoMarks, warning }) => {
          setError(warning ?? null);
          setCandidates((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
          if (clearedAutoMarks) {
            setMarks((prev) =>
              prev.filter(
                (m) => m.candidate_id !== updated.id || m.final_score !== null || m.reviewer_comment !== null,
              ),
            );
          }
          setReopenTarget(null);
        }}
      />

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete Candidate Permanently"
        message={
          deleteTarget
            ? `Permanently delete ${deleteTarget.full_name || deleteTarget.email} and all of their answers and marks? This cannot be undone.`
            : undefined
        }
        confirmLabel="Delete permanently"
        confirmVariant="danger"
        busy={modalBusy}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => {
          setModalError(null);
          setDeleteTarget(null);
        }}
      >
        {modalError && <Alert tone="rose">{modalError}</Alert>}
      </ConfirmModal>

      {credentials && <CredentialsModal credentials={credentials} onClose={() => setCredentials(null)} />}
    </div>
  );
}
