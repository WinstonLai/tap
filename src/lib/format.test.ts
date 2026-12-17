import { describe, expect, it } from 'vitest';
import {
  accessDays,
  daysPhrase,
  describeAnswerTimestamp,
  elapsedSeconds,
  formatDateTimeExactSgt,
  formatDateTimeSgt,
  formatDeadlineSgt,
  isExpired,
  isScheduled,
} from './format';

describe('Singapore-time formatting', () => {
  // 09:32 UTC = 17:32 SGT, a Thursday
  const iso = '2026-10-08T09:32:00Z';

  it('labels the expiry as SGT regardless of machine timezone', () => {
    expect(formatDateTimeSgt(iso)).toBe('Oct 08, 2026, 05:32 PM SGT');
  });

  it('formats exact SGT timestamps with seconds and handles midnight rollover', () => {
    expect(formatDateTimeExactSgt('2026-10-08T09:32:14Z')).toBe('Oct 08, 2026, 05:32:14 PM SGT');
    expect(formatDateTimeExactSgt('2026-10-01T16:00:05Z')).toBe('Oct 02, 2026, 12:00:05 AM SGT');
    expect(formatDateTimeExactSgt(null)).toBe('—');
    expect(formatDateTimeExactSgt('invalid')).toBe('—');
  });

  it('writes the deadline with weekday and ordinal day', () => {
    expect(formatDeadlineSgt(iso)).toBe('Thursday, 8th October 2026, 05:32 PM');
  });

  it('shows a dash for an invalid or missing date instead of throwing', () => {
    expect(formatDateTimeSgt('not a date')).toBe('—');
    expect(formatDateTimeSgt(null)).toBe('—');
    expect(formatDeadlineSgt('not a date')).toBe('—');
    expect(formatDeadlineSgt(undefined)).toBe('—');
  });

  it('rolls over to the next Singapore day', () => {
    expect(formatDeadlineSgt('2026-10-01T17:00:00Z')).toBe('Friday, 2nd October 2026, 01:00 AM');
  });

  it.each([
    ['2026-10-01T04:00:00Z', '1st'],
    ['2026-10-02T04:00:00Z', '2nd'],
    ['2026-10-03T04:00:00Z', '3rd'],
    ['2026-10-11T04:00:00Z', '11th'],
    ['2026-10-12T04:00:00Z', '12th'],
    ['2026-10-13T04:00:00Z', '13th'],
    ['2026-10-21T04:00:00Z', '21st'],
    ['2026-10-22T04:00:00Z', '22nd'],
    ['2026-10-23T04:00:00Z', '23rd'],
  ])('uses the right ordinal for %s', (when, ord) => {
    expect(formatDeadlineSgt(when)).toContain(`, ${ord} October`);
  });
});

describe('accessDays / daysPhrase', () => {
  const now = new Date('2026-10-05T09:32:00Z').getTime();

  it('counts whole days to expiry, to the nearest day', () => {
    expect(accessDays('2026-10-08T09:32:00Z', now)).toBe(3);
    expect(accessDays('2026-10-08T09:32:00Z', now + 5000)).toBe(3);
    expect(accessDays('2026-10-08T09:37:00Z', now)).toBe(3);
    expect(accessDays('2026-10-07T14:00:00Z', now)).toBe(2);
  });

  it('is at least 1 even when already expired or invalid', () => {
    expect(accessDays('2026-10-01T00:00:00Z', now)).toBe(1);
    expect(accessDays('invalid', now)).toBe(1);
  });

  it('spells out small numbers and singularises one', () => {
    expect(daysPhrase(1)).toBe('one day');
    expect(daysPhrase(3)).toBe('three days');
    expect(daysPhrase(10)).toBe('ten days');
    expect(daysPhrase(14)).toBe('14 days');
  });
});

describe('elapsedSeconds', () => {
  const start = '2026-10-03T08:00:00.000Z';

  it('is null when started_at or submitted_at is missing or reversed', () => {
    expect(elapsedSeconds(null, null)).toBeNull();
    expect(elapsedSeconds(null, start)).toBeNull();
    expect(elapsedSeconds(start, null)).toBeNull();
    expect(elapsedSeconds(start, '2026-10-03T07:00:00.000Z')).toBeNull();
  });

  it('measures start to submission', () => {
    expect(elapsedSeconds(start, '2026-10-03T09:30:15.000Z')).toBe(5415);
  });
});

describe('isScheduled / isExpired', () => {
  const now = Date.parse('2026-10-05T00:00:00Z');

  it('treats scheduled start as true only while in the future', () => {
    expect(isScheduled('2026-10-05T00:00:01Z', now)).toBe(true);
    expect(isScheduled('2026-10-05T00:00:00Z', now)).toBe(false);
    expect(isScheduled('2026-10-04T00:00:00Z', now)).toBe(false);
    for (const v of [null, undefined, '', 'garbage']) expect(isScheduled(v, now)).toBe(false);
  });

  it('checks expiry accurately', () => {
    expect(isExpired('2026-10-05T00:00:00Z', now)).toBe(true);
    expect(isExpired('2026-10-04T23:59:59Z', now)).toBe(true);
    expect(isExpired('2026-10-05T00:00:01Z', now)).toBe(false);
    for (const v of [null, undefined, '', 'garbage']) expect(isExpired(v, now)).toBe(false);
  });
});

describe('describeAnswerTimestamp', () => {
  it('returns null for missing or invalid answer timestamps', () => {
    expect(describeAnswerTimestamp(undefined)).toBeNull();
    expect(describeAnswerTimestamp(null)).toBeNull();
    expect(describeAnswerTimestamp({ updated_at: null })).toBeNull();
    expect(describeAnswerTimestamp({ updated_at: 'not-a-date' })).toBeNull();
  });

  it('falls back to Last saved only for legacy rows without created_at', () => {
    const res = describeAnswerTimestamp({ created_at: null, updated_at: '2026-10-08T09:32:14Z' });
    expect(res).toEqual({
      primaryLabel: 'Last saved',
      updatedAtIso: '2026-10-08T09:32:14.000Z',
      updatedAtDisplay: 'Oct 08, 2026, 05:32:14 PM SGT',
      createdAtIso: null,
      createdAtDisplay: null,
      inlineSummary: 'Last saved: Oct 08, 2026, 05:32:14 PM SGT',
      tooltip: 'Last saved (UTC): 2026-10-08T09:32:14.000Z',
    });
  });

  it('shows a single Saved timestamp when created_at and updated_at match to the second', () => {
    const exact = describeAnswerTimestamp({
      created_at: '2026-10-08T09:32:14.120Z',
      updated_at: '2026-10-08T09:32:14.950Z',
    });
    expect(exact?.primaryLabel).toBe('Saved');
    expect(exact?.createdAtDisplay).toBeNull();
    expect(exact?.inlineSummary).toBe('Saved: Oct 08, 2026, 05:32:14 PM SGT');
  });

  it('shows both Last saved and First saved when edited later', () => {
    const edited = describeAnswerTimestamp({
      created_at: '2026-10-08T09:32:14Z',
      updated_at: '2026-10-08T09:40:02Z',
    });
    expect(edited).toEqual({
      primaryLabel: 'Last saved',
      updatedAtIso: '2026-10-08T09:40:02.000Z',
      updatedAtDisplay: 'Oct 08, 2026, 05:40:02 PM SGT',
      createdAtIso: '2026-10-08T09:32:14.000Z',
      createdAtDisplay: 'Oct 08, 2026, 05:32:14 PM SGT',
      inlineSummary: 'Last saved: Oct 08, 2026, 05:40:02 PM SGT · First saved: Oct 08, 2026, 05:32:14 PM SGT',
      tooltip: 'First saved (UTC): 2026-10-08T09:32:14.000Z | Last saved (UTC): 2026-10-08T09:40:02.000Z',
    });
  });

  it('ignores created_at if it is after updated_at', () => {
    const skewed = describeAnswerTimestamp({
      created_at: '2026-10-08T09:45:00Z',
      updated_at: '2026-10-08T09:40:02Z',
    });
    expect(skewed?.primaryLabel).toBe('Last saved');
    expect(skewed?.createdAtDisplay).toBeNull();
    expect(skewed?.inlineSummary).toBe('Last saved: Oct 08, 2026, 05:40:02 PM SGT');
  });
});
