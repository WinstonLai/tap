import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { saveAs } from 'file-saver';
import { errorMessage, supabase } from '../../lib/supabase';
import { fetchAllRows } from '../../lib/paginate';
import type { Answer, AnswerKey, Assessment, Candidate, Mark, Question } from '../../lib/types';
import { formatDateTime, formatDuration, toLocalDateTimeInput } from '../../lib/format';
import { computeAutoMarks } from '../../lib/marking';
import { buildSummaryCsv, rankSummary } from '../../lib/summary';
import { buildSummaryReportBlob } from '../../lib/exportDocx';
import { buildInvitationEmail } from '../../lib/invitationEmail';
import AdminHeader from './AdminHeader';
import ActionMenu from '../../components/ActionMenu';
import { Alert, Badge, Button, Modal, Spinner } from '../../components/ui';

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

  // Add candidate form state
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [selectedAssessmentId, setSelectedAssessmentId] = useState('');
  const [scheduleMode, setScheduleMode] = useState<'now' | 'scheduled'>('now');
  const [startLocal, setStartLocal] = useState('');
  const [expiryLocal, setExpiryLocal] = useState('');
  const [creating, setCreating] = useState(false);

  // Edit access form state
  const [editStart, setEditStart] = useState('');
  const [editExpiry, setEditExpiry] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [aRows, cRows, qRows, mRows] = await Promise.all([
        fetchAllRows<Assessment>((from, to) =>
          supabase.from('assessments').select('*').order('created_at', { ascending: false }).range(from, to),
        ),
        fetchAllRows<Candidate>((from, to) =>
          supabase.from('candidates').select('*').order('created_at', { ascending: false }).range(from, to),
        ),
        fetchAllRows<Question>((from, to) =>
          supabase.from('questions').select('*').order('assessment_id').order('sort_order').range(from, to),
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
      if (firstPublished && !selectedAssessmentId) {
        setSelectedAssessmentId(firstPublished.id);
      }
    } catch (e) {
      setError(await errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [selectedAssessmentId]);

  useEffect(() => {
    void loadAll();
    // Warm up the Edge Function in the background
    void supabase.functions.invoke('admin-candidates', { body: { action: 'ping' } });
  }, []);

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
    const now = new Date();
    const exp = new Date(now.getTime() + 3 * 86_400_000);
    setStartLocal(toLocalDateTimeInput(new Date(now.getTime() + 3600_000).toISOString()));
    setExpiryLocal(toLocalDateTimeInput(exp.toISOString()));
    if (!selectedAssessmentId && publishedAssessments[0]) {
      setSelectedAssessmentId(publishedAssessments[0].id);
    }
    setAddOpen(true);
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setCreating(true);
    const expiresIso = new Date(expiryLocal).toISOString();
    const startsIso = scheduleMode === 'scheduled' && startLocal ? new Date(startLocal).toISOString() : undefined;

    const { data, error: fnErr } = await supabase.functions.invoke('admin-candidates', {
      body: {
        action: 'create',
        email,
        full_name: fullName,
        assessment_id: selectedAssessmentId,
        access_expires_at: expiresIso,
        ...(startsIso ? { access_starts_at: startsIso } : {}),
      },
    });
    setCreating(false);
    if (fnErr || !data?.candidate) {
      setError(await errorMessage(fnErr ?? data?.error ?? 'Failed to create candidate'));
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
  };

  const handleResetPassword = async (c: Candidate) => {
    if (!window.confirm(`Issue a new password for ${c.full_name || c.email}? The old password will stop working.`)) {
      return;
    }
    setError(null);
    const expired = Date.parse(c.access_expires_at) <= Date.now();
    const newExpiry = expired ? new Date(Date.now() + 3 * 86_400_000).toISOString() : undefined;
    const { data, error: fnErr } = await supabase.functions.invoke('admin-candidates', {
      body: { action: 'reset_password', candidate_id: c.id, ...(newExpiry ? { access_expires_at: newExpiry } : {}) },
    });
    if (fnErr || !data?.candidate) {
      setError(await errorMessage(fnErr ?? data?.error));
      return;
    }
    const updated = data.candidate as Candidate;
    setCandidates((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
    setCredentials({
      candidate: updated,
      password: data.password as string,
      isNew: false,
      assessment: assessmentsById[updated.assessment_id],
    });
  };

  const handleToggleActive = async (c: Candidate) => {
    if (c.is_active && !window.confirm(`Disable ${c.full_name || c.email}? They will be blocked immediately.`)) {
      return;
    }
    const { data, error: updErr } = await supabase
      .from('candidates')
      .update({ is_active: !c.is_active })
      .eq('id', c.id)
      .select()
      .single();
    if (updErr) {
      setError(await errorMessage(updErr));
      return;
    }
    setCandidates((prev) => prev.map((x) => (x.id === c.id ? (data as Candidate) : x)));
  };

  const handleReopen = async (c: Candidate) => {
    if (!window.confirm(`Reopen assessment for ${c.full_name || c.email}?`)) return;
    const { data, error: updErr } = await supabase
      .from('candidates')
      .update({ status: 'in_progress', submitted_at: null })
      .eq('id', c.id)
      .select()
      .single();
    if (updErr) {
      setError(await errorMessage(updErr));
      return;
    }
    setCandidates((prev) => prev.map((x) => (x.id === c.id ? (data as Candidate) : x)));
  };

  const handleDelete = async (c: Candidate) => {
    if (!window.confirm(`Permanently delete ${c.full_name || c.email} and all their answers & marks?`)) return;
    const { error: fnErr } = await supabase.functions.invoke('admin-candidates', {
      body: { action: 'delete', candidate_id: c.id },
    });
    if (fnErr) {
      setError(await errorMessage(fnErr));
      return;
    }
    setCandidates((prev) => prev.filter((x) => x.id !== c.id));
  };

  const openEditAccess = (c: Candidate) => {
    setEditAccessTarget(c);
    setEditStart(toLocalDateTimeInput(c.access_starts_at));
    setEditExpiry(toLocalDateTimeInput(c.access_expires_at));
  };

  const handleSaveAccess = async (e: FormEvent) => {
    e.preventDefault();
    if (!editAccessTarget) return;
    const patch: Record<string, unknown> = {
      access_expires_at: new Date(editExpiry).toISOString(),
      access_starts_at: editStart ? new Date(editStart).toISOString() : null,
    };
    const { data, error: updErr } = await supabase
      .from('candidates')
      .update(patch)
      .eq('id', editAccessTarget.id)
      .select()
      .single();
    if (updErr) {
      setError(await errorMessage(updErr));
      return;
    }
    setCandidates((prev) => prev.map((x) => (x.id === editAccessTarget.id ? (data as Candidate) : x)));
    setEditAccessTarget(null);
  };

  const handleAutoScoreSubmitted = async () => {
    const submitted = filteredCandidates.filter((c) => c.status === 'submitted');
    if (!submitted.length) return;
    setBusyMsg(`Auto-scoring ${submitted.length} submitted candidate(s)…`);
    setError(null);
    try {
      const assessmentIds = [...new Set(submitted.map((c) => c.assessment_id))];
      const [keyRows, ansRows] = await Promise.all([
        fetchAllRows<AnswerKey>((from, to) =>
          supabase.from('answer_key').select('*').in('assessment_id', assessmentIds).order('assessment_id').order('question_id').range(from, to),
        ),
        fetchAllRows<Pick<Answer, 'candidate_id' | 'assessment_id' | 'question_id' | 'rich_text_json' | 'code' | 'diagram_scene'>>((from, to) =>
          supabase
            .from('answers')
            .select('candidate_id,assessment_id,question_id,rich_text_json,code,diagram_scene')
            .in('candidate_id', submitted.map((c) => c.id))
            .order('candidate_id')
            .order('question_id')
            .range(from, to),
        ),
      ]);

      const keysByAssessment: Record<string, Record<string, AnswerKey>> = {};
      for (const k of keyRows) (keysByAssessment[k.assessment_id] ??= {})[k.question_id] = k;

      const answersByCand: Record<string, Record<string, Pick<Answer, 'rich_text_json' | 'code' | 'diagram_scene'>>> = {};
      for (const a of ansRows) (answersByCand[a.candidate_id] ??= {})[a.question_id] = a;

      const upserts = [];
      for (const c of submitted) {
        const qs = questionsByAssessment[c.assessment_id] ?? [];
        const { changed } = computeAutoMarks(
          c.id,
          c.assessment_id,
          qs,
          keysByAssessment[c.assessment_id] ?? {},
          answersByCand[c.id] ?? {},
          marksByCandidate[c.id] ?? {},
        );
        upserts.push(...changed);
      }
      if (upserts.length) {
        const { error: upErr } = await supabase.from('marks').upsert(upserts, { onConflict: 'candidate_id,question_id' });
        if (upErr) throw upErr;
      }
      await loadAll();
    } catch (e) {
      setError(await errorMessage(e));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleExportCsv = () => {
    const csv = buildSummaryCsv(filteredCandidates, questionsByAssessment, marksByCandidate, assessmentsById);
    const label = filterAssessmentId === 'all' ? 'all-batches' : assessmentsById[filterAssessmentId]?.slug ?? 'batch';
    saveAs(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `healthy365-summary-${label}.csv`);
  };

  const handleExportWord = async () => {
    setBusyMsg('Building Summary Word report…');
    try {
      const activeA = filterAssessmentId === 'all' ? null : assessmentsById[filterAssessmentId];
      const title = activeA ? `${activeA.cycle_name} — ${activeA.title}` : 'Healthy 365 Tech Assessment — All Batches Summary';
      const blob = await buildSummaryReportBlob(title, filteredCandidates, questionsByAssessment, marksByCandidate, assessmentsById);
      saveAs(blob, `healthy365-summary-${activeA?.slug ?? 'all'}.docx`);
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
            <Button variant="secondary" size="sm" onClick={handleExportCsv} disabled={!filteredCandidates.length}>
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
                const cnt = candidates.filter((c) => c.assessment_id === a.id).length;
                return (
                  <option key={a.id} value={a.id}>
                    [{a.cycle_name}] {a.title} ({a.status}, {cnt})
                  </option>
                );
              })}
            </select>
          </div>
          <span className="text-xs text-slate-500">
            Showing {summary.rows.length} candidate{summary.rows.length === 1 ? '' : 's'}
          </span>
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
                        <td className="px-4 py-3 font-mono text-xs text-slate-500">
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
                                { label: 'New password', onClick: () => void handleResetPassword(c) },
                                { label: 'Edit access', onClick: () => openEditAccess(c) },
                                {
                                  label: c.is_active ? 'Disable' : 'Enable',
                                  onClick: () => void handleToggleActive(c),
                                  danger: c.is_active,
                                },
                                ...(c.status === 'submitted'
                                  ? [{ label: 'Reopen', onClick: () => void handleReopen(c) }]
                                  : []),
                                { label: 'Delete', onClick: () => void handleDelete(c), danger: true },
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
            <Button type="button" variant="secondary" onClick={() => setEditAccessTarget(null)}>
              Cancel
            </Button>
            <Button type="submit">Save access window</Button>
          </div>
        </form>
      </Modal>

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
  const [copied, setCopied] = useState<'password' | 'email' | null>(null);

  const invitation = useMemo(
    () =>
      buildInvitationEmail({
        fullName: credentials.candidate.full_name,
        email: credentials.candidate.email,
        password: credentials.password,
        portalUrl: `${window.location.origin}${window.location.pathname}`,
        assessmentTitle: credentials.assessment?.title,
        cycleName: credentials.assessment?.cycle_name,
        accessStartsAt: credentials.candidate.access_starts_at,
        accessExpiresAt: credentials.candidate.access_expires_at,
        isNew: credentials.isNew,
      }),
    [credentials],
  );

  const copy = async (kind: 'password' | 'email', text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(kind);
    window.setTimeout(() => setCopied(null), 2000);
  };

  return (
    <Modal open title="Candidate Credentials (Shown Once)" onClose={onClose} maxWidth="max-w-2xl">
      <div className="space-y-4">
        {!credentials.candidate.is_active && (
          <Alert tone="amber">This candidate is currently disabled. Enable them before they can sign in.</Alert>
        )}

        <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 p-3.5">
          <div>
            <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">ONE-TIME PASSWORD</p>
            <p className="mt-0.5 font-mono text-lg font-bold text-slate-800">{credentials.password}</p>
          </div>
          <Button size="sm" variant="secondary" onClick={() => copy('password', credentials.password)}>
            {copied === 'password' ? 'Copied!' : 'Copy password'}
          </Button>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <label className="text-xs font-semibold uppercase text-slate-500">
              Ready-to-paste Invitation Email (Singapore Time)
            </label>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => copy('email', `Subject: ${invitation.subject}\n\n${invitation.body}`)}
            >
              {copied === 'email' ? 'Copied!' : 'Copy email'}
            </Button>
          </div>
          <p className="mb-2 text-xs text-slate-600">
            <strong>Subject:</strong> {invitation.subject}
          </p>
          <textarea
            readOnly
            rows={13}
            value={invitation.body}
            className="w-full rounded-lg border border-slate-300 bg-slate-50 p-3 font-mono text-xs text-slate-800"
          />
        </div>

        <div className="flex justify-end">
          <Button onClick={onClose}>Done</Button>
        </div>
      </div>
    </Modal>
  );
}
