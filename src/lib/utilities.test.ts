import { describe, expect, it } from 'vitest';
import { fetchAllRows } from './paginate';
import { shouldApplyRecovered } from './autosave/answerRecovery';
import { describeCandidateRpcError, describeSaveError, isPermanentSaveError } from './autosave/saveErrors';
import { buildCsp } from '../../vite-plugins/cspPlugin';
import { csvCell } from './scoring/csv';
import { renderAnswerNodesHtml } from './richtext/answerHtml';
import { createTiptapExtensions } from './richtext/tiptapExtensions';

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

  it('applies local recovery when newer OR when baseServerUpdatedAt matches server version under clock skew', () => {
    expect(shouldApplyRecovered(Date.parse('2026-10-10T10:05:00Z'), '2026-10-10T10:00:00Z')).toBe(true);
    expect(shouldApplyRecovered(Date.parse('2026-10-10T09:55:00Z'), '2026-10-10T10:00:00Z')).toBe(false);
    // Client clock 5 mins behind server, but edit was based on exact current server updated_at -> recover!
    expect(
      shouldApplyRecovered(
        Date.parse('2026-10-10T09:55:00Z'),
        '2026-10-10T10:00:00Z',
        '2026-10-10T10:00:00Z',
      ),
    ).toBe(true);
    expect(shouldApplyRecovered(Date.parse('2026-10-10T09:55:00Z'), null)).toBe(true);
  });

  it('classifies permanent Postgres constraint, RLS, and HTTP 413 save errors accurately', () => {
    expect(isPermanentSaveError({ code: '23514', message: 'answers_total_size_limit' })).toBe(true);
    expect(isPermanentSaveError({ code: '42501', message: 'row-level security violation' })).toBe(true);
    expect(isPermanentSaveError({ status: 413, message: 'Payload Too Large' })).toBe(true);
    expect(isPermanentSaveError({ message: 'Failed to fetch' })).toBe(false);
    expect(describeSaveError({ message: 'answers_total_size_limit' })).toContain('15 MB');
    expect(describeSaveError({ status: 413, message: 'Payload Too Large' })).toContain('maximum allowed size');
    expect(describeCandidateRpcError({ message: 'ACCESS_EXPIRED' })).toContain('access window has ended');
    expect(describeCandidateRpcError({ message: 'ASSESSMENT_UNAVAILABLE' })).toContain('currently unavailable');
    expect(describeCandidateRpcError({ message: 'ACCESS_NOT_STARTED' })).toContain('has not opened yet');
    expect(describeCandidateRpcError({ message: 'Not a candidate account' })).toContain('not registered');

    // Network/offline fetch errors translate to user-friendly messages (no raw TypeError jargon)
    const netMsg = describeSaveError(new TypeError('Failed to fetch'));
    expect(netMsg).not.toContain('TypeError');
    expect(netMsg).not.toContain('Failed to fetch');
    expect(netMsg.toLowerCase()).toContain('retry');
    const largeNetMsg = describeSaveError(new TypeError('Failed to fetch'), { payloadBytes: 9_000_000 });
    expect(largeNetMsg).toContain('9.0 MB');
    expect(largeNetMsg).toContain('pasted images');
    expect(describeCandidateRpcError(new TypeError('Failed to fetch'))).toContain('internet connection');
  });

  it('builds strict production CSP scoped to configured Supabase origin and fails fast on missing/invalid URLs', () => {
    const csp = buildCsp('https://abc123.supabase.co');
    expect(csp).toContain("connect-src 'self' https://abc123.supabase.co");
    expect(csp).toContain("worker-src 'self' blob:");
    expect(csp).not.toContain("worker-src 'self' blob: data:");
    expect(csp).not.toContain('openai.com');
    expect(csp).not.toContain('googleapis.com');

    expect(() => buildCsp(undefined)).toThrow(/VITE_SUPABASE_URL/);
    expect(() => buildCsp('')).toThrow(/VITE_SUPABASE_URL/);
    expect(() => buildCsp('   ')).toThrow(/VITE_SUPABASE_URL/);
    expect(() => buildCsp('javascript:alert(1)')).toThrow(/VITE_SUPABASE_URL/);
    expect(() => buildCsp('http://evil.example.com')).toThrow(/VITE_SUPABASE_URL/);
    expect(buildCsp('http://127.0.0.1:54321')).toContain("connect-src 'self' http://127.0.0.1:54321");
  });

  it('prevents CSV formula injection even with C0 control chars, leading whitespace, newlines, or pipes', () => {
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell('\x00=1+1')).toBe("'\x00=1+1");
    expect(csvCell('\x01+cmd')).toBe("'\x01+cmd");
    expect(csvCell(' =HYPERLINK("https://evil.example")')).toBe(`"' =HYPERLINK(""https://evil.example"")"`);
    expect(csvCell('\n=1+1')).toBe(`"'\n=1+1"`);
    expect(csvCell('|calc')).toBe("'|calc");
    expect(csvCell('Normal Name')).toBe('Normal Name');
  });

  it('renders malformed candidate Tiptap marks safely without crashing or excessive nesting', () => {
    const malformed = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'safe', marks: {} as unknown },
            { type: 'text', text: 'dedup', marks: Array(5000).fill({ type: 'bold' }) },
            { type: 'text', text: 'nulls', marks: [null, { type: 'italic' }] },
          ],
        },
        {
          type: 'heading',
          attrs: { level: 2.7 },
          content: [{ type: 'text', text: 'Truncated Heading' }],
        },
      ],
    };
    const html = renderAnswerNodesHtml(malformed as never);
    expect(html).toContain('safe');
    expect(html).toContain('<strong>dedup</strong>');
    expect(html).not.toContain('<strong><strong>');
    expect(html).toContain('<em>nulls</em>');
    expect(html).toContain('<h2>Truncated Heading</h2>');

    // Pathological node count is cleanly capped without OOM/freeze
    const hugeDoc = {
      type: 'doc',
      content: Array.from({ length: 6000 }, () => ({ type: 'paragraph', content: [{ type: 'text', text: 'x' }] })),
    };
    const cappedHtml = renderAnswerNodesHtml(hugeDoc as never);
    expect(cappedHtml).toContain('truncated for safe browser rendering');
  });

  it('disables Tiptap Link extension so SQL/Python identifiers never autolink', () => {
    const extensions = createTiptapExtensions();
    const names = extensions.map((e) => e.name);
    expect(names).not.toContain('link');
    const starter = extensions.find((e) => e.name === 'starterKit') as { options?: { link?: unknown } } | undefined;
    expect(starter?.options?.link).toBe(false);
  });
});
