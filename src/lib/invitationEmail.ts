import { accessDays, daysPhrase, formatDateTimeSgt, formatDeadlineSgt, isScheduled } from './format';

export interface InvitationParams {
  fullName: string | null;
  email: string;
  password: string;
  portalUrl: string;
  assessmentTitle?: string;
  cycleName?: string;
  /** Whether the assigned assessment includes a Healthy 365 sample dataset to download (defaults to true). */
  hasSampleData?: boolean;
  /** Scheduled start of access; the wording changes only while it is still in the future. */
  accessStartsAt?: string | null;
  accessExpiresAt: string;
  /** True for a first invitation; false when only the password was reset (candidate may be mid-assessment). */
  isNew?: boolean;
  now?: Date | number;
}

const stripLineBreaks = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();

/** Subject and body of the candidate invitation and password-reset emails (role-neutral across interns, contract, and full-time positions). */
export function buildInvitationEmail(p: InvitationParams): { subject: string; body: string } {
  const name = stripLineBreaks(p.fullName ?? '');
  const greetingName = name || 'candidate';
  const titleLabel = p.assessmentTitle ? stripLineBreaks(p.assessmentTitle) : '';
  const cycleLabel = p.cycleName ? stripLineBreaks(p.cycleName) : '';
  const cycleSuffix = cycleLabel ? ` (${cycleLabel})` : '';
  const assessmentLabel =
    titleLabel && cycleLabel && !titleLabel.includes(cycleLabel)
      ? `${titleLabel} (${cycleLabel})`
      : titleLabel || cycleLabel;

  const expires = formatDateTimeSgt(p.accessExpiresAt);
  const deadline = formatDeadlineSgt(p.accessExpiresAt);
  const nowMs = p.now instanceof Date ? p.now.getTime() : (p.now ?? Date.now());
  const startsAt = p.accessStartsAt && isScheduled(p.accessStartsAt, nowMs) ? p.accessStartsAt : null;

  const loginLines = [
    `Portal: ${p.portalUrl}`,
    `Email: ${p.email}`,
    `Password: ${p.password}`,
    ...(assessmentLabel ? [`Assessment: ${assessmentLabel}`] : []),
    ...(startsAt ? [`Access opens: ${formatDateTimeSgt(startsAt)}`] : []),
    `Access expires: ${expires}`,
  ].join('\n');

  if (p.isNew === false) {
    const subject = name
      ? `[Assessment] New login details for ${name}'s Technical Assessment${cycleSuffix}`
      : `[Assessment] New login details for the Technical Assessment${cycleSuffix}`;
    const body = `Hi ${greetingName},

Your password for the technical assessment portal has been reset. Please use the details below to sign in:
${loginLines}

${
  startsAt
    ? `You can sign in at any time, but the assessment only opens at ${formatDeadlineSgt(startsAt)} (Singapore Time).`
    : 'Your saved answers are kept, so you can pick up where you left off.'
} Please submit by ${deadline} (Singapore Time).

Thanks.`;
    return { subject, body };
  }

  const subject = name
    ? `[Assessment] ${name}'s Technical Assessment${cycleSuffix}`
    : `[Assessment] Technical Assessment${cycleSuffix}`;
  const within = Number.isNaN(Date.parse(p.accessExpiresAt))
    ? 'the access period'
    : daysPhrase(accessDays(p.accessExpiresAt, startsAt ? new Date(startsAt).getTime() : nowMs));
  const startingFrom = startsAt ? `, starting from ${formatDeadlineSgt(startsAt)} (Singapore Time)` : '';
  const opensNote = startsAt ? 'The assessment will only be available from the access opening time above. ' : '';
  const datasetNote =
    p.hasSampleData === false
      ? ''
      : 'Once signed in, please download the Healthy 365 sample dataset (.zip) from the welcome page before starting. ';

  const body = `Hi ${greetingName},

Thank you for your interest in joining the Chief Data Officer’s Office, Health Promotion Board.

You have been shortlisted for a role with us.

As part of the next step of the selection process, we would require you to:

1. Complete a technical assessment online within ${within}${startingFrom}.

1.1 Login details:
${loginLines}

1.2 Assessment instructions:
${opensNote}${datasetNote}You can save and exit at any time and resume later. Your active time is shown on screen; the total time from when you first open the assessment to your submission is also recorded. Please submit before your access expires.

2. Please share any example of your past data engineering or analytics project you have worked on. Kindly ensure that all code and/or reports are submitted in PDF format, as other file formats may be blocked by the email server and could affect our assessment of your submission.

Please ensure your responses to #1 and #2 are submitted by ${deadline} (Singapore Time). Kindly use "Reply All" to ensure all recipients receive your submission.

Thanks.`;

  return { subject, body };
}
