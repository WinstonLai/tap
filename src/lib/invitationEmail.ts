import { accessDays, formatDateTimeSgt, formatDeadlineSgt } from './format';

export interface InvitationParams {
  fullName: string | null;
  email: string;
  password: string;
  portalUrl: string;
  assessmentTitle?: string;
  cycleName?: string;
  accessStartsAt?: string | null;
  accessExpiresAt: string;
  isNew: boolean;
  now?: Date;
}

export function buildInvitationEmail(p: InvitationParams): { subject: string; body: string } {
  const greeting = p.fullName?.trim() ? `Hi ${p.fullName.trim()},` : 'Hi,';
  const now = p.now ?? new Date();
  const startsMs = p.accessStartsAt ? Date.parse(p.accessStartsAt) : NaN;
  const isScheduledFuture = !Number.isNaN(startsMs) && startsMs > now.getTime();
  const stripLineBreaks = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();
  const titleLabel = stripLineBreaks(p.assessmentTitle?.trim() || 'Healthy 365 Data Engineering Technical Assessment');
  const cycleLabel = p.cycleName ? stripLineBreaks(p.cycleName) : '';
  const deadlineStr = formatDeadlineSgt(p.accessExpiresAt);

  if (!p.isNew) {
    const resetAccessLines = isScheduledFuture && p.accessStartsAt
      ? [`Access opens: ${formatDateTimeSgt(p.accessStartsAt)}`, `Access until: ${deadlineStr}`]
      : [`Access until: ${deadlineStr}`];
    return {
      subject: `Updated login details — ${titleLabel}`,
      body: [
        greeting,
        '',
        `Here are your updated login details for the ${titleLabel}:`,
        '',
        `Portal URL: ${p.portalUrl}`,
        `Email:      ${p.email}`,
        `Password:   ${p.password}`,
        ...resetAccessLines,
        '',
        'Your previous answers (if any) remain saved. Please keep this password confidential.',
        '',
        'Best regards,',
        'HPB CDOO Data Engineering Hiring Team',
      ].join('\n'),
    };
  }

  const windowFromIso = isScheduledFuture && p.accessStartsAt ? p.accessStartsAt : now.toISOString();
  const days = accessDays(windowFromIso, p.accessExpiresAt);
  const daysPhrase = days === 1 ? '1 day' : `${days} days`;

  const accessLines = isScheduledFuture && p.accessStartsAt
    ? [
        `Access opens: ${formatDateTimeSgt(p.accessStartsAt)}`,
        `Access closes: ${deadlineStr} (${daysPhrase} from start)`,
      ]
    : [`Access closes: ${deadlineStr} (within ${daysPhrase})`];

  return {
    subject: `Invitation: ${titleLabel}${cycleLabel ? ` (${cycleLabel})` : ''}`,
    body: [
      greeting,
      '',
      `You are invited to complete the ${titleLabel}.`,
      '',
      'Login Details:',
      `Portal URL: ${p.portalUrl}`,
      `Email:      ${p.email}`,
      `Password:   ${p.password}`,
      ...accessLines,
      '',
      'Important Notes:',
      '- Your answers autosave as you work. You may click "Save & exit" and resume later before the deadline.',
      '- Only your active time on the assessment pages is counted by the timer; total elapsed time from when you first open the assessment to submission is also recorded.',
      '- Once signed in, download the Healthy 365 sample dataset (.zip) from the welcome page before starting.',
      '- Please complete this assessment independently and do not share the questions or dataset.',
      '',
      'All the best!',
      'HPB CDOO Data Engineering Hiring Team',
    ].join('\n'),
  };
}
