import { describe, expect, it } from 'vitest';
import { buildInvitationEmail } from './invitationEmail';
import { formatDateTimeSgt } from './format';

describe('invitationEmail', () => {
  it('formats Singapore time and scheduled start wording', () => {
    const res = buildInvitationEmail({
      fullName: 'Mei Ling',
      email: 'meiling@example.com',
      password: 'Abcd-Efgh-2345',
      portalUrl: 'https://example.github.io/tap/',
      assessmentTitle: 'Healthy 365 MVPA Variation',
      cycleName: '2026-Q3',
      accessStartsAt: '2026-10-10T01:00:00Z', // 9:00 am SGT
      accessExpiresAt: '2026-10-13T01:00:00Z',
      isNew: true,
      now: new Date('2026-10-08T00:00:00Z'),
    });

    expect(res.subject).toContain('Healthy 365 MVPA Variation');
    expect(res.subject).toContain('2026-Q3');
    expect(res.body).toContain('Hi Mei Ling,');
    expect(res.body).toContain('Access opens:');
    expect(res.body).toContain('SGT');
    expect(res.body).toContain('3 days from start');
    expect(res.body).toContain('Abcd-Efgh-2345');
  });

  it('generates shorter password-reset wording, includes future Access opens, and strips subject newlines', () => {
    const res = buildInvitationEmail({
      fullName: null,
      email: 'cand@example.com',
      password: 'Wxyz-1234-5678',
      portalUrl: 'https://example.github.io/tap/',
      assessmentTitle: 'Healthy 365\r\nInjected Header',
      accessStartsAt: '2026-10-10T01:00:00Z',
      accessExpiresAt: '2026-10-13T01:00:00Z',
      isNew: false,
      now: new Date('2026-10-08T00:00:00Z'),
    });
    expect(res.subject).toContain('Updated login details');
    expect(res.subject).not.toMatch(/[\r\n]/);
    expect(res.body).toContain('Access opens:');
    expect(res.body).toContain('Your previous answers');

    const badDateRes = buildInvitationEmail({
      fullName: null,
      email: 'cand@example.com',
      password: 'Wxyz-1234-5678',
      portalUrl: 'https://example.github.io/tap/',
      accessExpiresAt: 'invalid-date',
      isNew: false,
    });
    expect(badDateRes.body).toContain('—'); // safe on invalid date
    expect(formatDateTimeSgt('not-a-date')).toBe('—');
  });
});
