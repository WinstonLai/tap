import { describe, expect, it } from 'vitest';
import { buildInvitationEmail } from './invitationEmail';
import { formatDateTimeSgt } from './format';

const base = {
  fullName: 'John Luke Lim Kang',
  email: 'johnlim.kang@gmail.com',
  password: '5PEw-ZbcL-uG9H',
  accessExpiresAt: '2026-10-08T09:32:00Z',
  portalUrl: 'https://winstonlai.github.io/tap/',
  now: new Date('2026-10-05T09:32:00Z'),
};

describe('buildInvitationEmail', () => {
  it('builds the reference subject from the full name and appends cycle when provided', () => {
    expect(buildInvitationEmail(base).subject).toBe("[Assessment] John Luke Lim Kang's Technical Assessment");
    expect(buildInvitationEmail({ ...base, cycleName: '2026-Q3' }).subject).toBe(
      "[Assessment] John Luke Lim Kang's Technical Assessment (2026-Q3)",
    );
  });

  it('greets by full name and uses role-neutral wording plus sample dataset note', () => {
    const { subject, body } = buildInvitationEmail(base);
    expect(body.startsWith('Hi John Luke Lim Kang,\n')).toBe(true);
    expect(body).toContain(
      'Thank you for your interest in joining the Chief Data Officer’s Office, Health Promotion Board.',
    );
    expect(body).toContain('You have been shortlisted for a role with us.');
    expect(subject).not.toMatch(/\bintern(ship|ing)?\b/i);
    expect(body).not.toMatch(/\bintern(ship|ing)?\b/i);
    expect(body).toContain('As part of the next step of the selection process, we would require you to:');
    expect(body).toContain('Portal: https://winstonlai.github.io/tap/');
    expect(body).toContain('Email: johnlim.kang@gmail.com');
    expect(body).toContain('Password: 5PEw-ZbcL-uG9H');
    expect(body).toContain('Access expires: Oct 08, 2026, 05:32 PM SGT');
    expect(body).toContain(
      'Once signed in, please download the Healthy 365 sample dataset (.zip) from the welcome page before starting.',
    );
    expect(body).toContain(
      'You can save and exit at any time and resume later. Your active time is shown on screen; the total time from when you first open the assessment to your submission is also recorded. Please submit before your access expires.',
    );
    expect(body).toContain(
      '2. Please share any example of your past data engineering or analytics project you have worked on. Kindly ensure that all code and/or reports are submitted in PDF format, as other file formats may be blocked by the email server and could affect our assessment of your submission.',
    );
    expect(body).toContain(
      'Please ensure your responses to #1 and #2 are submitted by Thursday, 8th October 2026, 05:32 PM (Singapore Time). Kindly use "Reply All" to ensure all recipients receive your submission.',
    );
    expect(body.endsWith('Thanks.')).toBe(true);
  });

  it('includes variation/cycle in the Assessment line and omits dataset reminder when hasSampleData is false', () => {
    const withVariation = buildInvitationEmail({
      ...base,
      assessmentTitle: 'Healthy 365 MVPA Variation',
      cycleName: '2026-Q3',
    });
    expect(withVariation.body).toContain('\nAssessment: Healthy 365 MVPA Variation (2026-Q3)\n');

    const noDupCycle = buildInvitationEmail({
      ...base,
      assessmentTitle: 'Healthy 365 MVPA (2026-Q3)',
      cycleName: '2026-Q3',
    });
    expect(noDupCycle.body).toContain('\nAssessment: Healthy 365 MVPA (2026-Q3)\n');

    const noDataset = buildInvitationEmail({ ...base, hasSampleData: false });
    expect(noDataset.body).not.toContain('sample dataset');
    expect(noDataset.body).toContain('\n\n1.2 Assessment instructions:\nYou can save and exit');
  });

  it('derives the spelled-out time allowed from the expiry', () => {
    expect(buildInvitationEmail(base).body).toContain('online within three days.');
    const fiveDays = buildInvitationEmail({ ...base, accessExpiresAt: '2026-10-10T09:32:00Z' });
    expect(fiveDays.body).toContain('online within five days.');
  });

  it('falls back when there is no name', () => {
    for (const fullName of [null, '', '   ']) {
      const { subject, body } = buildInvitationEmail({ ...base, fullName });
      expect(subject).toBe('[Assessment] Technical Assessment');
      expect(body.startsWith('Hi candidate,\n')).toBe(true);
    }
  });

  it('does not throw on an invalid expiry', () => {
    const { body } = buildInvitationEmail({ ...base, accessExpiresAt: 'garbage' });
    expect(body).toContain('online within the access period.');
    expect(body).toContain('Access expires: —');
    expect(formatDateTimeSgt('not-a-date')).toBe('—');
  });

  it('starts every line without leading whitespace and uses clear hierarchical numbering', () => {
    const { body } = buildInvitationEmail({ ...base, hasSampleData: false });
    expect(body.split('\n').every((line) => !/^[ \t]/.test(line))).toBe(true);
    expect(body).toContain(
      'we would require you to:\n\n1. Complete a technical assessment online within three days.\n\n1.1 Login details:\nPortal: ',
    );
    expect(body).toContain(
      '\nEmail: johnlim.kang@gmail.com\nPassword: 5PEw-ZbcL-uG9H\nAccess expires: Oct 08, 2026, 05:32 PM SGT\n\n1.2 Assessment instructions:\nYou can save and exit',
    );
    expect(body).toContain('access expires.\n\n2. Please share');
    expect(body).toContain('submission.\n\nPlease ensure your responses');
  });

  it('states when a scheduled assessment opens and counts the days from then', () => {
    const { body } = buildInvitationEmail({
      ...base,
      accessStartsAt: '2026-10-07T02:00:00Z',
      accessExpiresAt: '2026-10-10T02:00:00Z',
    });
    expect(body).toContain('within three days, starting from Wednesday, 7th October 2026, 10:00 AM (Singapore Time).');
    expect(body).toContain(
      '\nAccess opens: Oct 07, 2026, 10:00 AM SGT\nAccess expires: Oct 10, 2026, 10:00 AM SGT\n',
    );
    expect(body).toContain(
      '1.2 Assessment instructions:\nThe assessment will only be available from the access opening time above. Once signed in, please download the Healthy 365 sample dataset (.zip) from the welcome page before starting. You can save and exit',
    );
  });

  it('keeps the start-now wording when the start time is absent or already past', () => {
    const plain = buildInvitationEmail(base).body;
    expect(buildInvitationEmail({ ...base, accessStartsAt: null }).body).toBe(plain);
    expect(buildInvitationEmail({ ...base, accessStartsAt: '2026-10-01T00:00:00Z' }).body).toBe(plain);
    expect(plain).not.toContain('Access opens');
  });

  it('sends a short password-reset message instead of the full invitation and strips newlines', () => {
    const { subject, body } = buildInvitationEmail({
      ...base,
      isNew: false,
      assessmentTitle: 'Healthy 365\r\nInjected Header',
      cycleName: '2026-Q3\nExtra',
    });
    expect(subject).toBe(
      "[Assessment] New login details for John Luke Lim Kang's Technical Assessment (2026-Q3 Extra)",
    );
    expect(subject).not.toMatch(/[\r\n]/);
    expect(subject).not.toMatch(/\bintern(ship|ing)?\b/i);
    expect(body.startsWith('Hi John Luke Lim Kang,\n')).toBe(true);
    expect(body).not.toMatch(/\bintern(ship|ing)?\b/i);
    expect(body).toContain('sign in:\nPortal: ');
    expect(body).toContain('\nEmail: johnlim.kang@gmail.com\nPassword: 5PEw-ZbcL-uG9H\n');
    expect(body).toContain('Assessment: Healthy 365 Injected Header (2026-Q3 Extra)');
    expect(body).toContain('Access expires: Oct 08, 2026, 05:32 PM SGT');
    expect(body).toContain(
      'Your saved answers are kept, so you can pick up where you left off. Please submit by Thursday, 8th October 2026, 05:32 PM (Singapore Time).',
    );
    expect(body).not.toContain('shortlisted');
    expect(body).not.toContain('past data engineering');
    expect(body.split('\n').every((line) => !/^[ \t]/.test(line))).toBe(true);
  });

  it('tells a not-yet-open candidate with a new password when the assessment opens', () => {
    const { body } = buildInvitationEmail({
      ...base,
      isNew: false,
      accessStartsAt: '2026-10-07T02:00:00Z',
    });
    expect(body).toContain('Access opens: Oct 07, 2026, 10:00 AM SGT');
    expect(body).toContain(
      'You can sign in at any time, but the assessment only opens at Wednesday, 7th October 2026, 10:00 AM (Singapore Time).',
    );
    expect(body).not.toContain('pick up where you left off');
  });
});
