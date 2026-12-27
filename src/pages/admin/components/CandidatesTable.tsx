import ActionMenu from '../../../components/ActionMenu';
import { Badge, Button } from '../../../components/ui';
import { formatDateTime, formatDuration, isExpired, isScheduled } from '../../../lib/format';
import type { SummaryRow } from '../../../lib/scoring/candidateRanking';
import type { Candidate } from '../../../lib/types';

export interface CandidatesTableProps {
  rows: SummaryRow[];
  isCrossVariation: boolean;
  onReview: (candidateId: string) => void;
  onResetPassword: (candidate: Candidate) => void;
  onEditAccess: (candidate: Candidate) => void;
  onCloseOut: (candidate: Candidate) => void;
  onToggleActive: (candidate: Candidate) => void;
  onReopen: (candidate: Candidate) => void;
  onDelete: (candidate: Candidate) => void;
}

export default function CandidatesTable({
  rows,
  isCrossVariation,
  onReview,
  onResetPassword,
  onEditAccess,
  onCloseOut,
  onToggleActive,
  onReopen,
  onDelete,
}: CandidatesTableProps) {
  return (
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
          {rows.length === 0 ? (
            <tr>
              <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                No candidates yet for this filter.
              </td>
            </tr>
          ) : (
            rows.map((row) => {
              const c = row.candidate;
              const expired = isExpired(c.access_expires_at);
              const scheduled = isScheduled(c.access_starts_at);
              return (
                <tr key={c.id} className="hover:bg-slate-50/70">
                  <td
                    className="px-4 py-3 font-mono text-xs text-slate-500"
                    title={isCrossVariation ? 'Filter to a single variation to view rankings' : undefined}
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
                    <div className="text-slate-500">{row.elapsed !== null ? formatDuration(row.elapsed) : '—'}</div>
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <button
                      type="button"
                      onClick={() => onEditAccess(c)}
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
                        onClick={() => onReview(c.id)}
                      >
                        {c.status === 'submitted' ? 'Mark & export' : 'View'}
                      </Button>
                      <ActionMenu
                        items={[
                          { label: 'New password', onClick: () => onResetPassword(c) },
                          { label: 'Edit access', onClick: () => onEditAccess(c) },
                          ...(c.status === 'in_progress'
                            ? [{ label: 'Close out & submit', onClick: () => onCloseOut(c) }]
                            : []),
                          {
                            label: c.is_active ? 'Disable' : 'Enable',
                            onClick: () => onToggleActive(c),
                            danger: c.is_active,
                          },
                          ...(c.status === 'submitted'
                            ? [{ label: 'Reopen', onClick: () => onReopen(c) }]
                            : []),
                          { label: 'Delete', onClick: () => onDelete(c), danger: true },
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
  );
}
