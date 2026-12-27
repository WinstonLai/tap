import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, FORM_INPUT_CLASS, FORM_LABEL_CLASS, Modal } from '../../../components/ui';
import { toLocalDateTimeInput } from '../../../lib/format';
import { errorMessage, supabase } from '../../../lib/supabase';
import type { Candidate } from '../../../lib/types';

export interface EditAccessWindowModalProps {
  target: Candidate | null;
  onClose: () => void;
  onSaved: (updated: Candidate) => void;
}

export default function EditAccessWindowModal({ target, onClose, onSaved }: EditAccessWindowModalProps) {
  const [editStart, setEditStart] = useState('');
  const [editExpiry, setEditExpiry] = useState('');
  const [editAccessError, setEditAccessError] = useState<string | null>(null);
  const [savingAccess, setSavingAccess] = useState(false);

  useEffect(() => {
    if (!target) return;
    setEditAccessError(null);
    setEditStart(toLocalDateTimeInput(target.access_starts_at));
    setEditExpiry(toLocalDateTimeInput(target.access_expires_at));
  }, [target]);

  const handleSaveAccess = async (e: FormEvent) => {
    e.preventDefault();
    if (!target) return;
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
      const { data, error: updErr } = await supabase
        .from('candidates')
        .update({
          access_expires_at: expDate.toISOString(),
          access_starts_at: startIso,
        })
        .eq('id', target.id)
        .select()
        .single();
      if (updErr) {
        setEditAccessError(await errorMessage(updErr));
        return;
      }
      onSaved(data as Candidate);
    } catch (err) {
      setEditAccessError(await errorMessage(err));
    } finally {
      setSavingAccess(false);
    }
  };

  return (
    <Modal
      open={Boolean(target)}
      title={`Edit Access — ${target?.full_name || target?.email || ''}`}
      onClose={() => !savingAccess && onClose()}
    >
      <form onSubmit={handleSaveAccess} className="space-y-4">
        {editAccessError && <Alert tone="rose">{editAccessError}</Alert>}
        <div>
          <label className={FORM_LABEL_CLASS}>Scheduled Start (leave blank for immediate)</label>
          <input
            type="datetime-local"
            value={editStart}
            onChange={(e) => setEditStart(e.target.value)}
            className={FORM_INPUT_CLASS}
          />
        </div>
        <div>
          <label className={FORM_LABEL_CLASS}>Access Expiry</label>
          <input
            type="datetime-local"
            required
            value={editExpiry}
            onChange={(e) => setEditExpiry(e.target.value)}
            className={FORM_INPUT_CLASS}
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={savingAccess}>
            Cancel
          </Button>
          <Button type="submit" disabled={savingAccess}>
            {savingAccess ? 'Saving…' : 'Save access window'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
