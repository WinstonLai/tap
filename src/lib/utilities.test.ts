import { describe, expect, it } from 'vitest';
import { fetchAllRows } from './paginate';
import { shouldApplyRecovered } from './recovery';
import { describeSaveError, isPermanentSaveError } from './saveErrors';
import { buildCsp } from '../../csp';

describe('core portal utilities', () => {
  it('paginates past PostgREST 1000-row limit', async () => {
    const rows = Array.from({ length: 2500 }, (_, i) => ({ id: i }));
    const result = await fetchAllRows(
      async (from, to) => ({ data: rows.slice(from, to + 1), error: null }),
      1000,
    );
    expect(result).toHaveLength(2500);
    expect(result[2499].id).toBe(2499);
  });

  it('applies local recovery only when local edit is newer than server updated_at', () => {
    expect(shouldApplyRecovered(Date.parse('2026-10-10T10:05:00Z'), '2026-10-10T10:00:00Z')).toBe(true);
    expect(shouldApplyRecovered(Date.parse('2026-10-10T09:55:00Z'), '2026-10-10T10:00:00Z')).toBe(false);
    expect(shouldApplyRecovered(Date.parse('2026-10-10T09:55:00Z'), null)).toBe(true);
  });

  it('classifies permanent Postgres constraint / RLS save errors accurately', () => {
    expect(isPermanentSaveError({ code: '23514', message: 'answers_total_size_limit' })).toBe(true);
    expect(isPermanentSaveError({ code: '42501', message: 'row-level security violation' })).toBe(true);
    expect(isPermanentSaveError({ message: 'Failed to fetch' })).toBe(false);
    expect(describeSaveError({ message: 'answers_total_size_limit' })).toContain('15 MB');
  });

  it('builds strict production CSP scoped to configured Supabase origin only', () => {
    const csp = buildCsp('https://abc123.supabase.co');
    expect(csp).toContain("connect-src 'self' https://abc123.supabase.co");
    expect(csp).not.toContain('openai.com');
    expect(csp).not.toContain('googleapis.com');
  });
});
