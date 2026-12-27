import { useEffect, useState } from 'react';
import { Alert, ConfirmModal } from '../../../components/ui';
import { formatDateTimeSgt, isExpired, toLocalDateTimeInput } from '../../../lib/format';
import { errorMessage, supabase } from '../../../lib/supabase';
import type { Candidate } from '../../../lib/types';

export interface ReopenCandidateModalProps {
  target: Candidate | null;
  onClose: () => void;
  onReopened: (result: { updated: Candidate; clearedAutoMarks: boolean; warning?: string }) => void;
}

export default function ReopenCandidateModal({ target, onClose, onReopened }: ReopenCandidateModalProps) {
  const [extendExpiry, setExtendExpiry] = useState(false);
  const [newExpiry, setNewExpiry] = useState('');
  const [reopenError, setReopenError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!target) return;
    setExtendExpiry(isExpired(target.access_expires_at));
    setNewExpiry(toLocalDateTimeInput(new Date(Date.now() + 3 * 86_400_000).toISOString()));
    setReopenError(null);
  }, [target]);

  const handleConfirmReopen = async () => {
    if (!target) return;
    setReopenError(null);
    const patch: Record<string, unknown> = { status: 'in_progress', submitted_at: null };
    if (extendExpiry) {
      const expDate = new Date(newExpiry);
      if (!newExpiry || Number.isNaN(expDate.getTime()) || expDate.getTime() <= Date.now()) {
        setReopenError('Please enter a valid future expiry date and time.');
        return;
      }
      if (target.access_starts_at && Date.parse(target.access_starts_at) >= expDate.getTime()) {
        setReopenError('Access expiry must be after the scheduled start time.');
        return;
      }
      patch.access_expires_at = expDate.toISOString();
    }

    setBusy(true);
    try {
      const { data, error: updErr } = await supabase
        .from('candidates')
        .update(patch)
        .eq('id', target.id)
        .select()
        .single();
      if (updErr) {
        setReopenError(await errorMessage(updErr));
        return;
      }
      const updated = data as Candidate;

      // Clear stale auto-only marks (preserve any rows with manual reviewer overrides/comments)
      const { error: delErr } = await supabase
        .from('marks')
        .delete()
        .eq('candidate_id', target.id)
        .is('final_score', null)
        .is('reviewer_comment', null);

      if (delErr) {
        onReopened({
          updated,
          clearedAutoMarks: false,
          warning: `Assessment reopened, but clearing stale auto-scores failed: ${await errorMessage(delErr)}. Re-run auto-scoring after re-submission.`,
        });
      } else {
        onReopened({ updated, clearedAutoMarks: true });
      }
    } catch (err) {
      setReopenError(await errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ConfirmModal
      open={Boolean(target)}
      title="Reopen Assessment"
      message={
        target
          ? `Reopen assessment for ${target.full_name || target.email}? Existing auto-only scores will be cleared until re-submitted (manual reviewer scores/comments are preserved).`
          : undefined
      }
      confirmLabel="Reopen assessment"
      busy={busy}
      onConfirm={() => void handleConfirmReopen()}
      onCancel={onClose}
    >
      {reopenError && <Alert tone="rose">{reopenError}</Alert>}
      {target && !target.is_active && (
        <Alert tone="amber">
          This candidate is currently <strong>disabled</strong>. Re-enable them so they can sign in after reopening.
        </Alert>
      )}
      {target && isExpired(target.access_expires_at) && (
        <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:text-amber-300">
          <p>
            Access expired on <strong>{formatDateTimeSgt(target.access_expires_at)}</strong>. Without extending expiry,
            the candidate will immediately see an “Access expired” screen.
          </p>
          <label className="flex items-center gap-2 font-medium">
            <input
              type="checkbox"
              checked={extendExpiry}
              onChange={(e) => setExtendExpiry(e.target.checked)}
            />
            <span>Extend access expiry when reopening</span>
          </label>
          {extendExpiry && (
            <input
              type="datetime-local"
              required
              value={newExpiry}
              onChange={(e) => setNewExpiry(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-surface px-2.5 py-1.5 text-sm text-slate-800"
            />
          )}
        </div>
      )}
    </ConfirmModal>
  );
}
