import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { buildCandidateReportBlob, buildSummaryReportBlob } from './exportDocx';
import type { Answer, AnswerKey, Assessment, Candidate, Mark, Question } from '../types';

describe('exportDocx', () => {
  const assessment: Assessment = {
    id: 'a1',
    slug: 'q3-mvpa',
    cycle_name: '2026-Q3',
    title: 'Healthy 365 MVPA Assessment',
    intro_md: 'Intro',
    domain_modules: ['heart_rate_mvpa'],
    sample_data_path: null,
    sample_data_files: [],
    status: 'published',
    total_marks: 100,
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-10-01T00:00:00Z',
  };

  const candidate: Candidate = {
    id: 'c1',
    assessment_id: 'a1',
    email: 'alex@example.com',
    full_name: 'Alex Tan',
    access_expires_at: '2026-10-20T00:00:00Z',
    is_active: true,
    status: 'submitted',
    started_at: '2026-10-10T01:00:00Z',
    submitted_at: '2026-10-10T02:30:00Z',
    active_seconds: 4200,
    last_heartbeat_at: null,
    password_issued_at: null,
    created_at: '2026-10-01T00:00:00Z',
  };

  const questions: Question[] = [
    {
      assessment_id: 'a1',
      id: 'C1',
      section: 'C',
      section_title: 'Section C: SQL',
      sort_order: 1,
      title: 'Compute MVPA bouts',
      prompt_md: 'Calculate **MVPA** >= 10 mins.',
      answer_type: 'code',
      max_score: 100,
    },
  ];

  const answers: Record<string, Answer> = {
    C1: {
      candidate_id: 'c1',
      assessment_id: 'a1',
      question_id: 'C1',
      rich_text_json: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Used LAG window function.' }] }] },
      rich_text_html: null,
      rich_text_plain: null,
      code: 'SELECT user_id FROM heart_rate_telemetry;',
      code_language: 'sql',
      diagram_scene: null,
      diagram_png: null,
      updated_at: '2026-10-10T02:00:00Z',
    },
  };

  const marks: Record<string, Mark> = {
    C1: {
      candidate_id: 'c1',
      assessment_id: 'a1',
      question_id: 'C1',
      auto_score: 90,
      rubric_hits: [{ id: 'C1-1', label: 'Uses LAG', points: 90, matched: true }],
      final_score: 92,
      reviewer_comment: 'Very clean query',
      reviewed_by: null,
      reviewed_at: null,
    },
  };

  const keys: Record<string, AnswerKey> = {
    C1: {
      assessment_id: 'a1',
      question_id: 'C1',
      model_answer_md: 'Model answer with 220 - age formula.',
      rubric: [],
    },
  };

  it('builds a valid candidate .docx containing code, rubric, comments, and model answer', async () => {
    const blob = await buildCandidateReportBlob(assessment, candidate, questions, answers, marks, keys, {
      includeRubric: true,
      includeModelAnswers: true,
    });
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const xml = await zip.file('word/document.xml')!.async('string');

    expect(xml).toContain('Healthy 365 MVPA Assessment');
    expect(xml).toContain('Alex Tan');
    expect(xml).toContain('SELECT user_id FROM heart_rate_telemetry;');
    expect(xml).toContain('Very clean query');
    expect(xml).toContain('Uses LAG');
    expect(xml).toContain('Model answer with 220 - age formula.');
  });

  it('builds a valid all-candidates summary .docx', async () => {
    const blob = await buildSummaryReportBlob(
      '2026-Q3 Summary',
      [candidate],
      { a1: questions },
      { c1: marks },
      { a1: assessment },
    );
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const xml = await zip.file('word/document.xml')!.async('string');
    expect(xml).toContain('2026-Q3 Summary');
    expect(xml).toContain('Alex Tan');
    expect(xml).toContain('92/100');
  });

  it('ignores untrusted candidate diagram_png and survives deeply nested or malformed Tiptap JSON', async () => {
    // Build 500-level nested blockquote JSON (would stack-overflow without depth limit)
    let nested: Record<string, unknown> = {
      type: 'paragraph',
      content: [{ type: 'text', text: 'deep text', marks: {} }],
    };
    for (let i = 0; i < 500; i++) {
      nested = { type: 'blockquote', content: [nested] };
    }
    const craftedAnswers: Record<string, Answer> = {
      C1: {
        ...answers.C1,
        rich_text_json: { type: 'doc', content: [nested, null as never] },
        // Malformed candidate diagram_png must NOT be embedded or throw
        diagram_png: 'data:image/png;base64,!!!invalid-base64!!!',
      },
    };
    const blob = await buildCandidateReportBlob(assessment, candidate, questions, craftedAnswers, marks, keys, {
      includeRubric: false,
      includeModelAnswers: false,
      renderedDiagrams: { C1: 'data:image/png;base64,bm90LWEtcG5n' }, // non-PNG bytes ignored safely
    });
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const mediaFiles = Object.keys(zip.files).filter((k) => k.startsWith('word/media/'));
    expect(mediaFiles).toEqual([]);
  });

  it('renders Markdown tables, Tiptap tables, nested lists, and caps oversized newline-stuffed code', async () => {
    const richQuestions: Question[] = [
      {
        ...questions[0],
        prompt_md: '| Column | Type |\n| :--- | :--- |\n| user_id | string |\n',
      },
    ];
    const richAnswers: Record<string, Answer> = {
      C1: {
        ...answers.C1,
        code: `${'SELECT 1;\n'.repeat(1600)}`,
        rich_text_json: {
          type: 'doc',
          content: [
            {
              type: 'bulletList',
              content: [
                {
                  type: 'listItem',
                  content: [
                    { type: 'paragraph', content: [{ type: 'text', text: 'Outer item' }] },
                    {
                      type: 'bulletList',
                      content: [
                        {
                          type: 'listItem',
                          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Nested sub-item' }] }],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
            {
              type: 'table',
              content: [
                {
                  type: 'tableRow',
                  content: [
                    { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Metric' }] }] },
                    { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'MVPA150' }] }] },
                  ],
                },
              ],
            },
          ],
        },
      },
    };
    const blob = await buildCandidateReportBlob(assessment, candidate, richQuestions, richAnswers, marks, keys, {
      includeRubric: false,
      includeModelAnswers: false,
    });
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const xml = await zip.file('word/document.xml')!.async('string');
    expect(xml).toContain('user_id');
    expect(xml).toContain('Outer item');
    expect(xml).toContain('Nested sub-item');
    expect(xml).toContain('MVPA150');
    expect(xml).toContain('truncated in Word export');
  });

  it('preserves lists & code inside table cells, shows diagram fallback when PNG is missing, and bounds multi-codeBlock stress docs', async () => {
    const stressDoc = {
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                {
                  type: 'tableCell',
                  content: [
                    {
                      type: 'orderedList',
                      content: [
                        { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'CellStepOne' }] }] },
                      ],
                    },
                    { type: 'codeBlock', content: [{ type: 'text', text: 'SELECT cell_code_ok' }] },
                  ],
                },
              ],
            },
          ],
        },
        ...Array.from({ length: 10 }, () => ({
          type: 'codeBlock',
          content: [{ type: 'text', text: 'SELECT 1;\n'.repeat(600) }],
        })),
      ],
    };

    const diagQ: Question[] = [{ ...questions[0], answer_type: 'diagram_plus_text' }];
    const diagAnswers: Record<string, Answer> = {
      C1: {
        ...answers.C1,
        code: null,
        rich_text_json: stressDoc,
        diagram_scene: { elements: [{ id: 'rect1', type: 'rectangle' }] },
      },
    };
    const blob = await buildCandidateReportBlob(assessment, candidate, diagQ, diagAnswers, marks, keys, {
      includeRubric: false,
      includeModelAnswers: false,
      renderedDiagrams: { C1: null },
    });
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const xml = await zip.file('word/document.xml')!.async('string');
    expect(xml).toContain('CellStepOne');
    expect(xml).toContain('SELECT cell_code_ok');
    expect(xml).toContain('Diagram present');
    expect(xml).not.toContain('(No answer provided)');
    expect(xml).toContain('truncated');
  });

  it('includes exact SGT per-answer timestamps (single save, multi-save, legacy, and omitted when unanswered)', async () => {
    const multiQs: Question[] = [
      { ...questions[0], id: 'Q1', sort_order: 1, title: 'Single save Q' },
      { ...questions[0], id: 'Q2', sort_order: 2, title: 'Multi save Q' },
      { ...questions[0], id: 'Q3', sort_order: 3, title: 'Legacy row Q' },
      { ...questions[0], id: 'Q4', sort_order: 4, title: 'Unanswered Q' },
    ];
    const multiAnswers: Record<string, Answer> = {
      Q1: {
        ...answers.C1,
        question_id: 'Q1',
        created_at: '2026-10-10T01:15:05Z',
        updated_at: '2026-10-10T01:15:05Z',
      },
      Q2: {
        ...answers.C1,
        question_id: 'Q2',
        created_at: '2026-10-10T01:20:00Z',
        updated_at: '2026-10-10T01:35:42Z',
      },
      Q3: {
        ...answers.C1,
        question_id: 'Q3',
        created_at: null,
        updated_at: '2026-10-10T01:50:11Z',
      },
    };
    const blob = await buildCandidateReportBlob(assessment, candidate, multiQs, multiAnswers, {}, {}, {
      includeRubric: false,
      includeModelAnswers: false,
    });
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const xml = await zip.file('word/document.xml')!.async('string');

    // Header exact SGT timestamps
    expect(xml).toContain('Oct 10, 2026, 09:00:00 AM SGT');
    expect(xml).toContain('Oct 10, 2026, 10:30:00 AM SGT');
    // Q1 single save
    expect(xml).toContain('Saved: Oct 10, 2026, 09:15:05 AM SGT');
    // Q2 multi-save
    expect(xml).toContain('Last saved: Oct 10, 2026, 09:35:42 AM SGT · First saved: Oct 10, 2026, 09:20:00 AM SGT');
    // Q3 legacy row
    expect(xml).toContain('Last saved: Oct 10, 2026, 09:50:11 AM SGT');
    // Q4 unanswered
    expect(xml).toContain('(No answer provided)');
  });
});
