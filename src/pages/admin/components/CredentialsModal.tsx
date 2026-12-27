import { useMemo, useState } from 'react';
import { Alert, Button, Modal } from '../../../components/ui';
import { formatDateTimeSgt, isExpired, isScheduled } from '../../../lib/format';
import { buildInvitationEmail } from '../../../lib/invitationEmail';
import type { Assessment, Candidate } from '../../../lib/types';

export interface IssuedCredentials {
  candidate: Candidate;
  password: string;
  isNew: boolean;
  assessment?: Assessment;
}

export default function CredentialsModal({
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
          <Button size="sm" variant="ghost" onClick={() => void copy('email', c.email)}>
            {copied === 'email' ? 'Copied' : 'Copy'}
          </Button>

          <span className="text-slate-500">Password</span>
          <span className="font-mono text-base font-semibold text-slate-800">{credentials.password}</span>
          <Button size="sm" variant="ghost" onClick={() => void copy('password', credentials.password)}>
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
            <Button size="sm" variant="secondary" onClick={() => void copy('subject', invitation.subject)}>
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
            <Button size="sm" variant="secondary" onClick={() => void copy('body', invitation.body)}>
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
