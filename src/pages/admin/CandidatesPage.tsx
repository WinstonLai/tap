import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { errorMessage, supabase } from '../../lib/supabase';
import { fetchAllRows } from '../../lib/paginate';
import type { Answer, AnswerKey, Assessment, Candidate, Mark, Question } from '../../lib/types';
import {
  formatDateTime,
  formatDateTimeSgt,
  formatDuration,
  isExpired,
  isScheduled,
  toLocalDateTimeInput,
} from '../../lib/format';
import { computeAutoMarks } from '../../lib/marking';
import { buildSummaryCsv, rankSummary } from '../../lib/summary';
import { buildInvitationEmail } from '../../lib/invitationEmail';
import AdminHeader from './AdminHeader';
import ActionMenu from '../../components/ActionMenu';
import { Alert, Badge, Button, ConfirmModal, Modal, Spinner } from '../../components/ui';

interface IssuedCredentials {
  candidate: Candidate;
  password: string;
  isNew: boolean;
  assessment?: Assessment;
}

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
  const [reopenExtendExpiry, setReopenExtendExpiry] = useState(false);
  const [reopenNewExpiry, setReopenNewExpiry] = useState('');
  const [reopenError, setReopenError] = useState<string | null>(null);
  const [closeOutTarget, setCloseOutTarget] = useState<Candidate | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Candidate | null>(null);
  const [modalBusy, setModalBusy] = useState(false);

  // Add candidate form state
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [selectedAssessmentId, setSelectedAssessmentId] = useState('');
  const [scheduleMode, setScheduleMode] = useState<'now' | 'scheduled'>('now');
  const [startLocal, setStartLocal] = useState('');
  const [expiryLocal, setExpiryLocal] = useState('');
  const [creating, setCreating] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  // Edit access form state
  const [editStart, setEditStart] = useState('');
  const [editExpiry, setEditExpiry] = useState('');
  const [editAccessError, setEditAccessError] = useState<string | null>(null);
  const [savingAccess, setSavingAccess] = useState(false);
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

      const firstPublished = aRows.find((a) => a.status === 'published');
      if (firstPublished) {
        setSelectedAssessmentId((prev) => prev || firstPublished.id);
      }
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

  const openAddModal = () => {
    setEmail('');
    setFullName('');
    setScheduleMode('now');
    setAddError(null);
    const now = new Date();
    const exp = new Date(now.getTime() + 3 * 86_400_000);
    setStartLocal(toLocalDateTimeInput(new Date(now.getTime() + 3600_000).toISOString()));
    setExpiryLocal(toLocalDateTimeInput(exp.toISOString()));
    const hasValidSelection = publishedAssessments.some((a) => a.id === selectedAssessmentId);
    if (!hasValidSelection) {
      setSelectedAssessmentId(publishedAssessments[0]?.id ?? '');
    }
    setAddOpen(true);
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setAddError(null);
    setError(null);

    const expDate = new Date(expiryLocal);
    if (!expiryLocal || Number.isNaN(expDate.getTime())) {
      setAddError('Please enter a valid access expiry date and time.');
      return;
    }
    let startsIso: string | undefined;
    if (scheduleMode === 'scheduled') {
      const startDate = new Date(startLocal);
      if (!startLocal || Number.isNaN(startDate.getTime())) {
        setAddError('Please enter a valid scheduled start date and time.');
        return;
      }
      if (startDate.getTime() >= expDate.getTime()) {
        setAddError('The scheduled start time must be earlier than the access expiry.');
        return;
      }
      startsIso = startDate.toISOString();
    }

    setCreating(true);
    try {
      const { data, error: fnErr } = await supabase.functions.invoke('admin-candidates', {
        body: {
          action: 'create',
          email,
          full_name: fullName,
          assessment_id: selectedAssessmentId,
          access_expires_at: expDate.toISOString(),
          ...(startsIso ? { access_starts_at: startsIso } : {}),
        },
      });
      if (fnErr || !data?.candidate) {
        setAddError(await errorMessage(fnErr ?? data?.error ?? 'Failed to create candidate'));
        return;
      }
      const created = data.candidate as Candidate;
      setCandidates((prev) => [created, ...prev]);
      setAddOpen(false);
      setCredentials({
        candidate: created,
        password: data.password as string,
        isNew: true,
        assessment: assessmentsById[created.assessment_id],
      });
    } catch (err) {
      setAddError(await errorMessage(err));
    } finally {
      setCreating(false);
    }
  };

  const openResetPasswordModal = (c: Candidate) => {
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

  const openReopenModal = (c: Candidate) => {
    const expired = isExpired(c.access_expires_at);
    setReopenTarget(c);
    setReopenExtendExpiry(expired);
    setReopenNewExpiry(toLocalDateTimeInput(new Date(Date.now() + 3 * 86_400_000).toISOString()));
    setReopenError(null);
  };

  const handleConfirmReopen = async () => {
    if (!reopenTarget) return;
    setReopenError(null);
    const patch: Record<string, unknown> = { status: 'in_progress', submitted_at: null };
    if (reopenExtendExpiry) {
      const expDate = new Date(reopenNewExpiry);
      if (!reopenNewExpiry || Number.isNaN(expDate.getTime()) || expDate.getTime() <= Date.now()) {
        setReopenError('Please enter a valid future expiry date and time.');
        return;
      }
      if (reopenTarget.access_starts_at && Date.parse(reopenTarget.access_starts_at) >= expDate.getTime()) {
        setReopenError('Access expiry must be after the scheduled start time.');
        return;
      }
      patch.access_expires_at = expDate.toISOString();
    }

    setModalBusy(true);
    setError(null);
    try {
      const { data, error: updErr } = await supabase
        .from('candidates')
        .update(patch)
        .eq('id', reopenTarget.id)
        .select()
        .single();
      if (updErr) {
        setReopenError(await errorMessage(updErr));
        return;
      }
      setCandidates((prev) => prev.map((x) => (x.id === reopenTarget.id ? (data as Candidate) : x)));

      // Clear stale auto-only marks (preserve any rows with manual reviewer overrides/comments)
      const { error: delErr } = await supabase
        .from('marks')
        .delete()
        .eq('candidate_id', reopenTarget.id)
        .is('final_score', null)
        .is('reviewer_comment', null);
      if (delErr) {
        setError(
          `Assessment reopened, but clearing stale auto-scores failed: ${await errorMessage(delErr)}. Re-run auto-scoring after re-submission.`,
        );
      } else {
        setMarks((prev) =>
          prev.filter(
            (m) => m.candidate_id !== reopenTarget.id || m.final_score !== null || m.reviewer_comment !== null,
          ),
        );
      }
      setReopenTarget(null);
    } catch (err) {
      setReopenError(await errorMessage(err));
    } finally {
      setModalBusy(false);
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

  const openEditAccess = (c: Candidate) => {
    setEditAccessTarget(c);
    setEditAccessError(null);
    setEditStart(toLocalDateTimeInput(c.access_starts_at));
    setEditExpiry(toLocalDateTimeInput(c.access_expires_at));
  };

  const handleSaveAccess = async (e: FormEvent) => {
    e.preventDefault();
    if (!editAccessTarget) return;
    setEditAccessError(null);
    const expDate = new Date(editExpiry);
    if (!editExpiry || Number.isNaN(expDate.getTime())) {
      setEditAccessError('Please enter a valid access expiry date and time.');
      return;
    }
    let startIso: string | null = null;
    if (editStart) {
      const startDate = new Date(editStart);
      if (Number.isNaN(startDate.getTime())) {
        setEditAccessError('Please enter a valid scheduled start date and time.');
        return;
      }
      if (startDate.getTime() >= expDate.getTime()) {
        setEditAccessError('Scheduled start must be before access expiry.');
        return;
      }
      startIso = startDate.toISOString();
    }

    if (savingAccess) return;
    setSavingAccess(true);
    try {
      const patch: Record<string, unknown> = {
        access_expires_at: expDate.toISOString(),
        access_starts_at: startIso,
      };
      const { data, error: updErr } = await supabase
        .from('candidates')
        .update(patch)
        .eq('id', editAccessTarget.id)
        .select()
        .single();
      if (updErr) {
        setEditAccessError(await errorMessage(updErr));
        return;
      }
      setCandidates((prev) => prev.map((x) => (x.id === editAccessTarget.id ? (data as Candidate) : x)));
      setEditAccessTarget(null);
    } catch (err) {
      setEditAccessError(await errorMessage(err));
    } finally {
      setSavingAccess(false);
    }
  };

  const handleAutoScoreSubmitted = async () => {
    const submitted = filteredCandidates.filter((c) => c.status === 'submitted');
    if (!submitted.length) return;
    setBusyMsg(`Auto-scoring ${submitted.length} submitted candidate(s)…`);
    setError(null);
    try {
      const assessmentIds = [...new Set(submitted.map((c) => c.assessment_id))];
      const [keyRows, qRows] = await Promise.all([
        fetchAllRows<AnswerKey>((from, to) =>
          supabase
            .from('answer_key')
            .select('*')
            .in('assessment_id', assessmentIds)
            .order('assessment_id')
            .order('question_id')
            .range(from, to),
        ),
        fetchAllRows<Question>((from, to) =>
          supabase
            .from('questions')
            .select('*')
            .in('assessment_id', assessmentIds)
            .order('assessment_id')
            .order('sort_order')
            .order('id', { ascending: true })
            .range(from, to),
        ),
      ]);

      const keysByAssessment: Record<string, Record<string, AnswerKey>> = {};
      for (const k of keyRows) (keysByAssessment[k.assessment_id] ??= {})[k.question_id] = k;
      const freshQsByAssessment: Record<string, Question[]> = {};
      for (const q of qRows) (freshQsByAssessment[q.assessment_id] ??= []).push(q);

      // Process candidates in bounded batches to avoid HTTP 414 URI limits and huge single-response payloads
      const BATCH_SIZE = 20;
      const UPSERT_CHUNK = 200;
      for (let i = 0; i < submitted.length; i += BATCH_SIZE) {
        const batch = submitted.slice(i, i + BATCH_SIZE);
        const batchIds = batch.map((c) => c.id);
        setBusyMsg(`Auto-scoring candidates ${i + 1}–${Math.min(i + BATCH_SIZE, submitted.length)} of ${submitted.length}…`);

        const [ansRows, existingMarksRows] = await Promise.all([
          fetchAllRows<Pick<Answer, 'candidate_id' | 'assessment_id' | 'question_id' | 'rich_text_json' | 'code' | 'diagram_scene'>>((from, to) =>
            supabase
              .from('answers')
              .select('candidate_id,assessment_id,question_id,rich_text_json,code,diagram_scene')
              .in('candidate_id', batchIds)
              .order('candidate_id')
              .order('question_id')
              .range(from, to),
          ),
          fetchAllRows<Mark>((from, to) =>
            supabase
              .from('marks')
              .select('*')
              .in('candidate_id', batchIds)
              .order('candidate_id')
              .order('question_id')
              .range(from, to),
          ),
        ]);

        const answersByCand: Record<string, Record<string, Pick<Answer, 'rich_text_json' | 'code' | 'diagram_scene'>>> = {};
        for (const a of ansRows) (answersByCand[a.candidate_id] ??= {})[a.question_id] = a;
        const freshMarksByCand: Record<string, Record<string, Mark>> = {};
        for (const m of existingMarksRows) (freshMarksByCand[m.candidate_id] ??= {})[m.question_id] = m;

        const upserts = [];
        for (const c of batch) {
          const qs = freshQsByAssessment[c.assessment_id] ?? [];
          const { changed } = computeAutoMarks(
            c.id,
            c.assessment_id,
            qs,
            keysByAssessment[c.assessment_id] ?? {},
            answersByCand[c.id] ?? {},
            freshMarksByCand[c.id] ?? {},
          );
          upserts.push(...changed);
        }

        for (let u = 0; u < upserts.length; u += UPSERT_CHUNK) {
          const { error: upErr } = await supabase
            .from('marks')
            .upsert(upserts.slice(u, u + UPSERT_CHUNK), { onConflict: 'candidate_id,question_id' });
          if (upErr) throw upErr;
        }
      }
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
        import('../../lib/exportDocx'),
        import('file-saver'),
      ]);
      const activeA = filterAssessmentId === 'all' ? null : assessmentsById[filterAssessmentId];
      const title = activeA ? `${activeA.cycle_name} — ${activeA.title}` : 'Healthy 365 Tech Assessment — All Batches Summary';
      const blob = await buildSummaryReportBlob(title, filteredCandidates, questionsByAssessment, marksByCandidate, assessmentsById);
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
            <Button variant="secondary" size="sm" onClick={() => void handleExportCsv()} disabled={!filteredCandidates.length}>
              Summary CSV
            </Button>
            <Button variant="secondary" size="sm" onClick={handleExportWord} disabled={!filteredCandidates.length || Boolean(busyMsg)}>
              Summary Word
            </Button>
            <Button onClick={openAddModal}>+ Add candidate</Button>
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
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-surface shadow-sm">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Rank</th>
                  <th className="px-4 py-3">Candidate</th>
                  <th className="px-4 py-3">Cycle / Variation</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Score</th>
                  <th className="px-4 py-3">Active / Elapsed</th>
                  <th className="px-4 py-3">Access Window</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {summary.rows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                      No candidates yet for this filter.
                    </td>
                  </tr>
                ) : (
                  summary.rows.map((row) => {
                    const c = row.candidate;
                    const expired = Date.parse(c.access_expires_at) <= Date.now();
                    const scheduled = Boolean(c.access_starts_at && Date.parse(c.access_starts_at) > Date.now());
                    return (
                      <tr key={c.id} className="hover:bg-slate-50/70">
                        <td
                          className="px-4 py-3 font-mono text-xs text-slate-500"
                          title={summary.isCrossVariation ? 'Filter to a single variation to view rankings' : undefined}
                        >
                          {row.rank !== null ? `#${row.rank}` : '—'}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-800">{c.full_name || c.email}</div>
                          <div className="text-xs text-slate-500">{c.email}</div>
                          {!c.is_active && <Badge tone="rose">Disabled</Badge>}
                        </td>
                        <td className="px-4 py-3">
                          <div className="text-xs font-medium text-emerald-700 dark:text-emerald-300">{row.cycleName}</div>
                          <div className="max-w-[220px] truncate text-xs text-slate-500" title={row.assessmentTitle}>
                            {row.assessmentTitle}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <Badge
                            tone={
                              c.status === 'submitted'
                                ? 'emerald'
                                : c.status === 'in_progress'
                                  ? 'sky'
                                  : scheduled
                                    ? 'indigo'
                                    : 'slate'
                            }
                          >
                            {c.status === 'submitted'
                              ? 'Submitted'
                              : c.status === 'in_progress'
                                ? 'In progress'
                                : scheduled
                                  ? 'Scheduled'
                                  : 'Not started'}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs">
                          {row.hasMarks && row.total !== null ? (
                            <span className="font-semibold text-slate-800">
                              {row.total} / {row.maxTotal}
                              {!row.hasCompleteMarks && (
                                <span className="ml-1 font-sans text-[11px] font-normal text-amber-700 dark:text-amber-300">
                                  (partial)
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-slate-500">not marked</span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-600">
                          <div>{formatDuration(c.active_seconds)}</div>
                          <div className="text-slate-500">
                            {row.elapsed !== null ? formatDuration(row.elapsed) : '—'}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <button
                            type="button"
                            onClick={() => openEditAccess(c)}
                            className="text-left hover:underline"
                            title="Click to edit start/expiry"
                          >
                            {c.access_starts_at && (
                              <div className="text-slate-500">Opens: {formatDateTime(c.access_starts_at)}</div>
                            )}
                            <div className={expired ? 'text-rose-700 dark:text-rose-400' : 'text-slate-700'}>
                              Until: {formatDateTime(c.access_expires_at)}
                            </div>
                          </button>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant={c.status === 'submitted' ? 'primary' : 'secondary'}
                              onClick={() => navigate(`/admin/review/${c.id}`)}
                            >
                              {c.status === 'submitted' ? 'Mark & export' : 'View'}
                            </Button>
                            <ActionMenu
                              items={[
                                { label: 'New password', onClick: () => openResetPasswordModal(c) },
                                { label: 'Edit access', onClick: () => openEditAccess(c) },
                                ...(c.status === 'in_progress'
                                  ? [{ label: 'Close out & submit', onClick: () => setCloseOutTarget(c) }]
                                  : []),
                                {
                                  label: c.is_active ? 'Disable' : 'Enable',
                                  onClick: () => handleToggleActive(c),
                                  danger: c.is_active,
                                },
                                ...(c.status === 'submitted'
                                  ? [{ label: 'Reopen', onClick: () => openReopenModal(c) }]
                                  : []),
                                { label: 'Delete', onClick: () => setDeleteTarget(c), danger: true },
                              ]}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </main>

      {/* Add candidate modal */}
      <Modal open={addOpen} title="Add Candidate" onClose={() => setAddOpen(false)}>
        <form onSubmit={handleCreate} className="space-y-4">
          {addError && <Alert tone="rose">{addError}</Alert>}
          <div>
            <label className="block text-sm font-medium text-slate-700">Assigned Assessment Variation</label>
            <select
              required
              value={selectedAssessmentId}
              onChange={(e) => setSelectedAssessmentId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-800"
            >
              {publishedAssessments.length === 0 ? (
                <option value="">No published variations available</option>
              ) : (
                publishedAssessments.map((a) => (
                  <option key={a.id} value={a.id}>
                    [{a.cycle_name}] {a.title}
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700">Candidate Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="candidate@university.edu.sg"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-800"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700">Full Name</label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Alex Tan"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-800"
            />
          </div>

          <div className="space-y-2">
            <span className="block text-sm font-medium text-slate-700">Access Opening</span>
            <div className="flex gap-4 text-sm">
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  checked={scheduleMode === 'now'}
                  onChange={() => setScheduleMode('now')}
                />
                Start now
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  checked={scheduleMode === 'scheduled'}
                  onChange={() => setScheduleMode('scheduled')}
                />
                Schedule start time
              </label>
            </div>
            {scheduleMode === 'scheduled' && (
              <input
                type="datetime-local"
                required
                value={startLocal}
                onChange={(e) => {
                  setStartLocal(e.target.value);
                  const d = new Date(e.target.value);
                  if (!Number.isNaN(d.getTime())) {
                    setExpiryLocal(toLocalDateTimeInput(new Date(d.getTime() + 3 * 86_400_000).toISOString()));
                  }
                }}
                className="w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-800"
              />
            )}
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700">Access Expiry (local time)</label>
            <input
              type="datetime-local"
              required
              value={expiryLocal}
              onChange={(e) => setExpiryLocal(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-800"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={creating || !publishedAssessments.length}>
              {creating ? 'Creating…' : 'Create & generate password'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit access modal */}
      <Modal
        open={Boolean(editAccessTarget)}
        title={`Edit Access — ${editAccessTarget?.full_name || editAccessTarget?.email || ''}`}
        onClose={() => setEditAccessTarget(null)}
      >
        <form onSubmit={handleSaveAccess} className="space-y-4">
          {editAccessError && <Alert tone="rose">{editAccessError}</Alert>}
          <div>
            <label className="block text-sm font-medium text-slate-700">Scheduled Start (leave blank for immediate)</label>
            <input
              type="datetime-local"
              value={editStart}
              onChange={(e) => setEditStart(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-800"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700">Access Expiry</label>
            <input
              type="datetime-local"
              required
              value={editExpiry}
              onChange={(e) => setEditExpiry(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-800"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setEditAccessTarget(null)} disabled={savingAccess}>
              Cancel
            </Button>
            <Button type="submit" disabled={savingAccess}>
              {savingAccess ? 'Saving…' : 'Save access window'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Reset password modal (explicit opt-in if access expired) */}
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

      {/* Close out in-progress submission modal */}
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

      {/* Disable candidate confirmation modal */}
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

      {/* Reopen assessment modal (warns & offers extension if expired) */}
      <ConfirmModal
        open={Boolean(reopenTarget)}
        title="Reopen Assessment"
        message={
          reopenTarget
            ? `Reopen assessment for ${reopenTarget.full_name || reopenTarget.email}? Existing auto-only scores will be cleared until re-submitted (manual reviewer scores/comments are preserved).`
            : undefined
        }
        confirmLabel="Reopen assessment"
        busy={modalBusy}
        onConfirm={() => void handleConfirmReopen()}
        onCancel={() => setReopenTarget(null)}
      >
        {reopenError && <Alert tone="rose">{reopenError}</Alert>}
        {reopenTarget && !reopenTarget.is_active && (
          <Alert tone="amber">
            This candidate is currently <strong>disabled</strong>. Re-enable them so they can sign in after reopening.
          </Alert>
        )}
        {reopenTarget && isExpired(reopenTarget.access_expires_at) && (
          <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:text-amber-300">
            <p>
              Access expired on <strong>{formatDateTimeSgt(reopenTarget.access_expires_at)}</strong>. Without extending
              expiry, the candidate will immediately see an “Access expired” screen.
            </p>
            <label className="flex items-center gap-2 font-medium">
              <input
                type="checkbox"
                checked={reopenExtendExpiry}
                onChange={(e) => setReopenExtendExpiry(e.target.checked)}
              />
              <span>Extend access expiry when reopening</span>
            </label>
            {reopenExtendExpiry && (
              <input
                type="datetime-local"
                required
                value={reopenNewExpiry}
                onChange={(e) => setReopenNewExpiry(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-surface px-2.5 py-1.5 text-sm text-slate-800"
              />
            )}
          </div>
        )}
      </ConfirmModal>

      {/* Delete candidate modal */}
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

      {/* One-time credentials & SGT invitation email modal */}
      {credentials && (
        <CredentialsModal credentials={credentials} onClose={() => setCredentials(null)} />
      )}
    </div>
  );
}

function CredentialsModal({
  credentials,
  onClose,
}: {
  credentials: IssuedCredentials;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState<'email' | 'password' | 'subject' | 'body' | 'failed' | null>(null);

  // Built once per issued password: the text depends on the clock, so re-rendering must not change what gets copied.
  const { invitation, expired, scheduled } = useMemo(() => {
    const c = credentials.candidate;
    return {
      invitation: buildInvitationEmail({
        fullName: c.full_name,
        email: c.email,
        password: credentials.password,
        portalUrl: `${window.location.origin}${window.location.pathname}`,
        assessmentTitle: credentials.assessment?.title,
        cycleName: credentials.assessment?.cycle_name,
        hasSampleData: credentials.assessment ? Boolean(credentials.assessment.sample_data_path) : true,
        accessStartsAt: c.access_starts_at,
        accessExpiresAt: c.access_expires_at,
        isNew: credentials.isNew,
      }),
      expired: isExpired(c.access_expires_at),
      scheduled: isScheduled(c.access_starts_at),
    };
  }, [credentials]);

  const copy = async (kind: 'email' | 'password' | 'subject' | 'body', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
    } catch {
      setCopied('failed');
    }
    window.setTimeout(() => setCopied(null), 2500);
  };

  const c = credentials.candidate;

  return (
    <Modal
      open
      title={credentials.isNew ? 'Candidate created' : 'New password issued'}
      onClose={onClose}
      maxWidth="max-w-2xl"
    >
      <div className="space-y-4">
        <Alert tone="amber">
          This password is shown only once. Copy it now — you can always issue a new one later.
        </Alert>

        {!c.is_active && (
          <Alert tone="amber">
            This candidate is currently <strong>disabled</strong> and cannot sign in. Enable them before sending these
            details.
          </Alert>
        )}

        {expired && (
          <Alert tone="amber">
            This candidate’s access has <strong>already expired</strong>, so the dates in the email below are in the
            past. Set a new expiry on the candidates page, then issue a new password before sending.
          </Alert>
        )}

        {copied === 'failed' && (
          <Alert tone="rose">Could not access the clipboard. Select the text on screen and copy it manually.</Alert>
        )}

        <div className="grid grid-cols-[110px_1fr_auto] items-center gap-2 rounded-lg border border-slate-200 bg-surface p-3.5 text-sm">
          <span className="text-slate-500">Email</span>
          <span className="truncate font-mono text-slate-800">{c.email}</span>
          <Button size="sm" variant="ghost" onClick={() => copy('email', c.email)}>
            {copied === 'email' ? 'Copied' : 'Copy'}
          </Button>

          <span className="text-slate-500">Password</span>
          <span className="font-mono text-base font-semibold text-slate-800">{credentials.password}</span>
          <Button size="sm" variant="ghost" onClick={() => copy('password', credentials.password)}>
            {copied === 'password' ? 'Copied' : 'Copy'}
          </Button>

          {credentials.assessment && (
            <>
              <span className="text-slate-500">Assessment</span>
              <span className="text-slate-800">
                {credentials.assessment.title} ({credentials.assessment.cycle_name})
              </span>
              <span />
            </>
          )}

          {scheduled && c.access_starts_at && (
            <>
              <span className="text-slate-500">Opens</span>
              <span className="text-slate-800">{formatDateTimeSgt(c.access_starts_at)}</span>
              <span />
            </>
          )}

          <span className="text-slate-500">Expires</span>
          <span className="text-slate-800">{formatDateTimeSgt(c.access_expires_at)}</span>
          <span />
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <label htmlFor="invite-subject" className="text-sm font-medium text-slate-700">
              Invitation email: subject
            </label>
            <Button size="sm" variant="secondary" onClick={() => copy('subject', invitation.subject)}>
              {copied === 'subject' ? 'Copied ✓' : 'Copy subject'}
            </Button>
          </div>
          <input
            id="invite-subject"
            readOnly
            value={invitation.subject}
            aria-label="Invitation email subject"
            className="w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 font-mono text-xs text-slate-800"
          />
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <label htmlFor="invite-body" className="text-sm font-medium text-slate-700">
              Invitation email: body
            </label>
            <Button size="sm" variant="secondary" onClick={() => copy('body', invitation.body)}>
              {copied === 'body' ? 'Copied ✓' : 'Copy body'}
            </Button>
          </div>
          <textarea
            id="invite-body"
            readOnly
            rows={16}
            value={invitation.body}
            aria-label="Invitation email body"
            className="w-full rounded-lg border border-slate-300 bg-surface p-3 font-mono text-xs text-slate-800"
          />
        </div>

        <div className="flex justify-end">
          <Button onClick={onClose}>Done</Button>
        </div>
      </div>
    </Modal>
  );
}
