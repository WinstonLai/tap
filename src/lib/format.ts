// Date, duration, Singapore-time (Asia/Singapore), and elapsed-time helpers.

export function formatDuration(seconds: number | null | undefined): string {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m ${String(rem).padStart(2, '0')}s`;
  return `${rem}s`;
}

const LOCAL_DATETIME_FMT = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '—';
  return LOCAL_DATETIME_FMT.format(ms);
}

const SGT = 'Asia/Singapore';

const SGT_DATETIME_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: SGT,
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

const SGT_EXACT_DATETIME_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: SGT,
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

const SGT_DEADLINE_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: SGT,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

/** Newer ICU builds put a narrow no-break space before AM/PM; emails want a plain space. */
const plainSpaces = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');

/** Like formatDateTime but always in Singapore time and labelled, e.g. "Oct 08, 2026, 05:32 PM SGT". */
export function formatDateTimeSgt(iso: string | null | undefined): string {
  const ms = iso ? Date.parse(iso) : Number.NaN;
  if (Number.isNaN(ms)) return '—';
  return `${plainSpaces(SGT_DATETIME_FMT.format(ms))} SGT`;
}

/** Exact Singapore-time timestamp with seconds, e.g. "Oct 08, 2026, 05:32:14 PM SGT". */
export function formatDateTimeExactSgt(iso: string | null | undefined): string {
  const ms = iso ? Date.parse(iso) : Number.NaN;
  if (Number.isNaN(ms)) return '—';
  return `${plainSpaces(SGT_EXACT_DATETIME_FMT.format(ms))} SGT`;
}

export interface AnswerTimestampSummary {
  primaryLabel: 'Saved' | 'Last saved';
  updatedAtIso: string;
  updatedAtDisplay: string;
  createdAtIso: string | null;
  createdAtDisplay: string | null;
  inlineSummary: string;
  tooltip: string;
}

/**
 * Formats server-stamped per-answer timestamps for admin review UI and Word exports.
 * - Returns `null` when the answer has no valid `updated_at`.
 * - Legacy pre-migration rows (`created_at` missing/null) show `Last saved` only.
 * - Single-save answers (`created_at` and `updated_at` format identically to the second) show `Saved`.
 * - Multi-save answers show both `Last saved` and `First saved`.
 */
export function describeAnswerTimestamp(
  answer: { created_at?: string | null; updated_at?: string | null } | null | undefined,
): AnswerTimestampSummary | null {
  const updatedRaw = answer?.updated_at ?? null;
  if (!updatedRaw) return null;
  const updatedMs = Date.parse(updatedRaw);
  if (Number.isNaN(updatedMs)) return null;

  const updatedAtIso = new Date(updatedMs).toISOString();
  const updatedAtDisplay = formatDateTimeExactSgt(updatedAtIso);
  const createdRaw = answer?.created_at ?? null;
  const createdMs = createdRaw ? Date.parse(createdRaw) : Number.NaN;
  const hasValidCreated = Boolean(createdRaw) && !Number.isNaN(createdMs) && createdMs <= updatedMs;

  if (!hasValidCreated || !createdRaw) {
    return {
      primaryLabel: 'Last saved',
      updatedAtIso,
      updatedAtDisplay,
      createdAtIso: null,
      createdAtDisplay: null,
      inlineSummary: `Last saved: ${updatedAtDisplay}`,
      tooltip: `Last saved (UTC): ${updatedAtIso}`,
    };
  }

  const createdAtIso = new Date(createdMs).toISOString();
  const createdAtDisplay = formatDateTimeExactSgt(createdAtIso);
  if (createdAtDisplay === updatedAtDisplay) {
    return {
      primaryLabel: 'Saved',
      updatedAtIso,
      updatedAtDisplay,
      createdAtIso: null,
      createdAtDisplay: null,
      inlineSummary: `Saved: ${updatedAtDisplay}`,
      tooltip: `Saved (UTC): ${updatedAtIso}`,
    };
  }

  return {
    primaryLabel: 'Last saved',
    updatedAtIso,
    updatedAtDisplay,
    createdAtIso,
    createdAtDisplay,
    inlineSummary: `Last saved: ${updatedAtDisplay} · First saved: ${createdAtDisplay}`,
    tooltip: `First saved (UTC): ${createdAtIso} | Last saved (UTC): ${updatedAtIso}`,
  };
}

function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;
}

/** Singapore-time deadline for emails, e.g. "Thursday, 8th October 2026, 05:32 PM". */
export function formatDeadlineSgt(iso: string | null | undefined): string {
  const ms = iso ? Date.parse(iso) : Number.NaN;
  if (Number.isNaN(ms)) return '—';
  const parts = Object.fromEntries(SGT_DEADLINE_FMT.formatToParts(ms).map((p) => [p.type, p.value]));
  return `${parts.weekday}, ${ordinal(Number(parts.day))} ${parts.month} ${parts.year}, ${parts.hour}:${parts.minute} ${parts.dayPeriod}`;
}

/** Server-stamped elapsed seconds between started_at and submitted_at (or now if omitted). */
export function elapsedSeconds(startedAt: string | null | undefined, submittedAt: string | null | undefined): number | null {
  if (!startedAt || !submittedAt) return null;
  const start = Date.parse(startedAt);
  const end = Date.parse(submittedAt);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  return Math.round((end - start) / 1000);
}

/** Whole days from `now` until `expiresAtIso`, to the nearest day, never below 1. */
export function accessDays(expiresAtIso: string, now = Date.now()): number {
  const to = Date.parse(expiresAtIso);
  if (Number.isNaN(to)) return 1;
  return Math.max(1, Math.round((to - now) / 86_400_000));
}

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

/** 1 -> "one day", 3 -> "three days", 14 -> "14 days". */
export function daysPhrase(n: number): string {
  return `${n >= 0 && n <= 10 ? NUMBER_WORDS[n] : n} ${n === 1 ? 'day' : 'days'}`;
}

export function isExpired(iso: string | null | undefined, now = Date.now()): boolean {
  if (!iso) return false;
  const ms = Date.parse(iso);
  return !Number.isNaN(ms) && now >= ms;
}

/** True while a scheduled start is still in the future. No start time (or an unreadable one) means open. */
export function isScheduled(startsAtIso: string | null | undefined, now = Date.now()): boolean {
  if (!startsAtIso) return false;
  const ms = Date.parse(startsAtIso);
  return !Number.isNaN(ms) && now < ms;
}

export function toLocalDateTimeInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
