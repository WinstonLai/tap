import { describe, expect, it } from 'vitest';
import {
  computeAutoMarks,
  effectiveScore,
  extractDiagramText,
  isAnswered,
  MAX_SCAN_CHARS,
  richTextToPlain,
  scoreAnswer,
  sectionTotals,
} from './marking';
import { isSafeDiagramFileEntry } from '../diagram/diagramScene';
import type { Question, RubricItem } from '../types';

describe('marking', () => {
  it('extracts plain text iteratively from deeply nested Tiptap JSON and enforces MAX_SCAN_CHARS', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'MVPA uses 220 - age' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'a'.repeat(MAX_SCAN_CHARS + 500) }] },
      ],
    };
    const plain = richTextToPlain(doc);
    expect(plain.startsWith('MVPA uses 220 - age\n')).toBe(true);
    expect(plain.length).toBeLessThanOrEqual(MAX_SCAN_CHARS);
  });

  it('ignores deleted, invisible, spoofed originalText, and cross-source diagram labels and skips ReDoS regexes', () => {
    const text = extractDiagramText({
      elements: [
        { type: 'text', text: 'dim_user', originalText: 'spoofed_secret_keyword', opacity: 100, fontSize: 16, width: 80, height: 20 },
        { type: 'text', text: 'hidden_zero', opacity: 0 },
        { type: 'text', text: 'hidden_tiny_opacity', opacity: 1 },
        { type: 'text', text: 'hidden_micro_font', opacity: 100, fontSize: 0.5 },
        { type: 'text', text: 'hidden_transparent', opacity: 100, strokeColor: 'transparent' },
        { type: 'text', text: 'hidden_zero_width', opacity: 100, width: 0, height: 20 },
        { type: 'text', text: 'deleted_label', isDeleted: true, opacity: 100 },
      ],
    });
    expect(text).toContain('dim_user');
    expect(text).not.toContain('spoofed_secret_keyword');
    expect(text).not.toContain('hidden_zero');
    expect(text).not.toContain('hidden_tiny_opacity');
    expect(text).not.toContain('hidden_micro_font');
    expect(text).not.toContain('hidden_transparent');
    expect(text).not.toContain('hidden_zero_width');
    expect(text).not.toContain('deleted_label');

    // Diagram text must NOT score on a pure rich_text question
    const richTextRubric: RubricItem[] = [
      { id: '1', label: 'Mentions PDPA', points: 10, patterns: ['pdpa'], match: 'any', source: 'text' },
    ];
    const hiddenDiagramAns = {
      rich_text_json: null,
      code: null,
      diagram_scene: { elements: [{ type: 'text', text: 'pdpa', opacity: 100 }] },
    };
    expect(scoreAnswer(hiddenDiagramAns, richTextRubric, 10, 'rich_text').score).toBe(0);
    expect(scoreAnswer(hiddenDiagramAns, richTextRubric, 10, 'diagram_plus_text').score).toBe(10);

    // Unsafe ReDoS pattern is skipped without hanging
    const redosRubric: RubricItem[] = [
      { id: '1', label: 'Bad', points: 10, patterns: ['(a+)+$'], match: 'any', source: 'text' },
    ];
    const evilAns = {
      rich_text_json: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: `${'a'.repeat(40)}!` }] }] },
      code: null,
      diagram_scene: null,
    };
    expect(scoreAnswer(evilAns, redosRubric, 10, 'rich_text').score).toBe(0);
  });

  it('scores answers with code fallback to text and caps at max_score', () => {
    const rubric: RubricItem[] = [
      { id: '1', label: 'Uses ROW_NUMBER', points: 6, patterns: ['row_number'], match: 'any', source: 'code' },
      { id: '2', label: 'Uses 5000 steps', points: 6, patterns: ['5000', 'activity_date'], match: 'all', source: 'code' },
    ];
    const ans = {
      rich_text_json: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'ROW_NUMBER() over activity_date >= 5000' }] }],
      },
      code: '',
      diagram_scene: null,
    };
    const res = scoreAnswer(ans, rubric, 10);
    expect(res.score).toBe(10); // capped at max_score
    expect(res.hits.every((h) => h.matched)).toBe(true);
    expect(res.hits.every((h) => h.matchedViaFallback === true)).toBe(true);
    expect(isAnswered(ans)).toBe(true);

    // When actual code is present, matchedViaFallback is omitted
    const codeRes = scoreAnswer(
      { rich_text_json: null, code: 'SELECT ROW_NUMBER() OVER (PARTITION BY activity_date) FROM t WHERE steps >= 5000', diagram_scene: null },
      rubric,
      10,
    );
    expect(codeRes.hits.every((h) => h.matched && !h.matchedViaFallback)).toBe(true);
  });

  it('computes auto marks scoped to assessment_id and respects reviewer overrides', () => {
    const questions: Question[] = [
      {
        assessment_id: 'a1',
        id: 'A1',
        section: 'A',
        section_title: 'Section A',
        sort_order: 1,
        title: 'Q1',
        prompt_md: 'p',
        answer_type: 'rich_text',
        max_score: 10,
      },
    ];
    const keys = {
      A1: {
        rubric: [{ id: 'A1-1', label: 'Mentions PDPA', points: 10, patterns: ['pdpa'], match: 'any' as const, source: 'text' as const }],
      },
    };
    const answers = {
      A1: {
        rich_text_json: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Comply with Singapore PDPA.' }] }] },
        code: null,
        diagram_scene: null,
      },
    };
    const { changed, marks } = computeAutoMarks('c1', 'a1', questions, keys, answers, {});
    expect(changed).toHaveLength(1);
    expect(changed[0].assessment_id).toBe('a1');
    expect(changed[0].auto_score).toBe(10);

    marks.A1.final_score = 8.5;
    expect(effectiveScore(marks.A1)).toBe(8.5);
    expect(sectionTotals(questions, marks).total).toBe(8.5);
  });

  it('blocks invisible keyword stuffing beyond Tiptap depth 40 and white/transparent diagram stroke colors', () => {
    let deep: Record<string, unknown> = {
      type: 'paragraph',
      content: [{ type: 'text', text: 'secret_pdpa_keyword' }],
    };
    for (let i = 0; i < 45; i++) {
      deep = { type: 'blockquote', content: [deep] };
    }
    const stuffed = {
      rich_text_json: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Visible prose only.' }] },
          deep,
        ],
      },
      code: null,
      diagram_scene: null,
    };
    const rubric: RubricItem[] = [
      { id: '1', label: 'PDPA', points: 10, patterns: ['secret_pdpa_keyword'], match: 'any', source: 'text' },
    ];
    expect(richTextToPlain(stuffed.rich_text_json)).not.toContain('secret_pdpa_keyword');
    expect(scoreAnswer(stuffed, rubric, 10, 'rich_text').score).toBe(0);

    const invisibleColors = ['#ffffff', '#fff', '#fefefe', 'white', 'rgba(0, 0, 0, 0)', '#00000000', 'hsl(0, 0%, 100%)'];
    const spoofedDiagram = {
      elements: [
        ...invisibleColors.map((strokeColor, idx) => ({
          type: 'text',
          text: `hidden_kw_${idx}`,
          opacity: 100,
          fontSize: 16,
          width: 100,
          height: 20,
          strokeColor,
        })),
        {
          type: 'text',
          text: 'visible_dim_user',
          opacity: 100,
          fontSize: 16,
          width: 100,
          height: 20,
          strokeColor: '#1e1e1e',
        },
      ],
    };
    const extracted = extractDiagramText(spoofedDiagram);
    expect(extracted).toContain('visible_dim_user');
    for (let i = 0; i < invisibleColors.length; i++) {
      expect(extracted).not.toContain(`hidden_kw_${i}`);
    }
  });

  it('short-circuits isAnswered cleanly across code, diagram, and rich_text edge cases and revalidates mutated file entries', () => {
    expect(isAnswered(null)).toBe(false);
    expect(
      isAnswered({
        rich_text_json: { type: 'doc', content: [{ type: 'paragraph' }] },
        code: `${' '.repeat(2000)}SELECT 1`,
        diagram_scene: null,
      }),
    ).toBe(false);
    expect(
      isAnswered({
        rich_text_json: null,
        code: 'SELECT 1;',
        diagram_scene: null,
      }),
    ).toBe(true);
    expect(
      isAnswered({
        rich_text_json: null,
        code: null,
        diagram_scene: { elements: [{ id: 'rect1', type: 'rectangle', isDeleted: false }] },
      }),
    ).toBe(true);

    const fileEntry: Record<string, unknown> = { dataURL: 'data:image/png;base64,iVBORw0KGgo=' };
    expect(isSafeDiagramFileEntry(fileEntry)).toBe(true);
    expect(isSafeDiagramFileEntry(fileEntry)).toBe(true);
    fileEntry.dataURL = 'data:image/svg+xml;base64,PHN2Zz4=';
    expect(isSafeDiagramFileEntry(fileEntry)).toBe(false);
  });
});
