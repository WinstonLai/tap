import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, FORM_INPUT_CLASS, FORM_LABEL_CLASS, Modal } from '../../../components/ui';
import { toLocalDateTimeInput } from '../../../lib/format';
import { errorMessage, supabase } from '../../../lib/supabase';
import type { Assessment, Candidate } from '../../../lib/types';

export interface AddCandidateModalProps {
  open: boolean;
  publishedAssessments: Assessment[];
  onClose: () => void;
  onCreated: (created: Candidate, password: string) => void;
}

export default function AddCandidateModal({
  open,
  publishedAssessments,
  onClose,
  onCreated,
}: AddCandidateModalProps) {
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [selectedAssessmentId, setSelectedAssessmentId] = useState('');
  const [scheduleMode, setScheduleMode] = useState<'now' | 'scheduled'>('now');
  const [startLocal, setStartLocal] = useState('');
  const [expiryLocal, setExpiryLocal] = useState('');
  const [creating, setCreating] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setEmail('');
    setFullName('');
    setScheduleMode('now');
    setAddError(null);
    const now = new Date();
    const exp = new Date(now.getTime() + 3 * 86_400_000);
    setStartLocal(toLocalDateTimeInput(new Date(now.getTime() + 3600_000).toISOString()));
    setExpiryLocal(toLocalDateTimeInput(exp.toISOString()));
    setSelectedAssessmentId((prev) =>
      publishedAssessments.some((a) => a.id === prev) ? prev : (publishedAssessments[0]?.id ?? ''),
    );
  }, [open, publishedAssessments]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setAddError(null);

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
      onCreated(data.candidate as Candidate, data.password as string);
    } catch (err) {
      setAddError(await errorMessage(err));
    } finally {
      setCreating(false);
    }
  };

  return (
    <Modal open={open} title="Add Candidate" onClose={() => !creating && onClose()}>
      <form onSubmit={handleCreate} className="space-y-4">
        {addError && <Alert tone="rose">{addError}</Alert>}
        <div>
          <label className={FORM_LABEL_CLASS}>Assigned Assessment Variation</label>
          <select
            required
            value={selectedAssessmentId}
            onChange={(e) => setSelectedAssessmentId(e.target.value)}
            className={FORM_INPUT_CLASS}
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
          <label className={FORM_LABEL_CLASS}>Candidate Email</label>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="candidate@university.edu.sg"
            className={FORM_INPUT_CLASS}
          />
        </div>

        <div>
          <label className={FORM_LABEL_CLASS}>Full Name</label>
          <input
            type="text"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Alex Tan"
            className={FORM_INPUT_CLASS}
          />
        </div>

        <div className="space-y-2">
          <span className={FORM_LABEL_CLASS}>Access Opening</span>
          <div className="flex gap-4 text-sm">
            <label className="flex items-center gap-1.5">
              <input type="radio" checked={scheduleMode === 'now'} onChange={() => setScheduleMode('now')} />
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
          <label className={FORM_LABEL_CLASS}>Access Expiry (local time)</label>
          <input
            type="datetime-local"
            required
            value={expiryLocal}
            onChange={(e) => setExpiryLocal(e.target.value)}
            className={FORM_INPUT_CLASS}
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={creating}>
            Cancel
          </Button>
          <Button type="submit" disabled={creating || !publishedAssessments.length}>
            {creating ? 'Creating…' : 'Create & generate password'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
