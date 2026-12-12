import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { buildCandidateReportBlob, buildSummaryReportBlob } from './exportDocx';
import type { Answer, AnswerKey, Assessment, Candidate, Mark, Question } from './types';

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
});
