import {
  BorderStyle,
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { marked, type Token, type Tokens } from 'marked';
import type { JSONContent } from '@tiptap/react';
import type { Answer, AnswerKey, Assessment, Candidate, Mark, Question } from './types';
import { elapsedSeconds, formatDateTime, formatDuration } from './format';
import { effectiveScore, sectionTotals } from './marking';
import { rankSummary } from './summary';

export interface CandidateReportOptions {
  includeRubric: boolean;
  includeModelAnswers: boolean;
  /** Re-rendered PNG data URLs keyed by question_id (preferred over stored diagram_png). */
  renderedDiagrams?: Record<string, string | null>;
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array | null {
  const match = dataUrl.match(/^data:image\/png;base64,(.+)$/);
  if (!match) return null;
  const b64 = match[1];
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function markdownToParagraphs(md: string): Paragraph[] {
  const out: Paragraph[] = [];
  const tokens = marked.lexer(md ?? '');
  for (const tok of tokens as Token[]) {
    if (tok.type === 'heading') {
      const h = tok as Tokens.Heading;
      out.push(
        new Paragraph({
          text: h.text,
          heading: h.depth <= 2 ? HeadingLevel.HEADING_3 : HeadingLevel.HEADING_4,
          spacing: { before: 140, after: 60 },
        }),
      );
    } else if (tok.type === 'code') {
      const c = tok as Tokens.Code;
      for (const line of c.text.split('\n')) {
        out.push(
          new Paragraph({
            children: [new TextRun({ text: line || ' ', font: 'Courier New', size: 18 })],
            shading: { type: ShadingType.CLEAR, fill: 'F1F5F9' },
            spacing: { before: 0, after: 20 },
          }),
        );
      }
    } else if (tok.type === 'list') {
      const l = tok as Tokens.List;
      for (const item of l.items) {
        out.push(
          new Paragraph({
            text: item.text,
            bullet: { level: 0 },
            spacing: { after: 40 },
          }),
        );
      }
    } else if (tok.type === 'paragraph' || tok.type === 'blockquote') {
      const text = 'text' in tok ? String(tok.text) : '';
      if (text.trim()) {
        out.push(new Paragraph({ text, spacing: { after: 80 } }));
      }
    }
  }
  return out;
}

function tiptapToParagraphs(doc: JSONContent | null | undefined): Paragraph[] {
  if (!doc || !Array.isArray(doc.content)) return [];
  const out: Paragraph[] = [];

  const runsFromInline = (nodes?: JSONContent[]): TextRun[] => {
    const runs: TextRun[] = [];
    for (const n of nodes ?? []) {
      if (n.type === 'text' && typeof n.text === 'string') {
        const marks = new Set((n.marks ?? []).map((m) => m.type));
        runs.push(
          new TextRun({
            text: n.text,
            bold: marks.has('bold'),
            italics: marks.has('italic'),
            strike: marks.has('strike'),
            font: marks.has('code') ? 'Courier New' : undefined,
          }),
        );
      } else if (n.type === 'hardBreak') {
        runs.push(new TextRun({ break: 1 }));
      }
    }
    return runs;
  };

  const walk = (node: JSONContent) => {
    if (node.type === 'paragraph') {
      const runs = runsFromInline(node.content);
      out.push(new Paragraph({ children: runs.length ? runs : [new TextRun('')], spacing: { after: 80 } }));
    } else if (node.type === 'heading') {
      const runs = runsFromInline(node.content);
      out.push(new Paragraph({ children: runs, heading: HeadingLevel.HEADING_4, spacing: { before: 100, after: 40 } }));
    } else if (node.type === 'codeBlock') {
      const text = (node.content ?? []).map((c) => c.text ?? '').join('');
      for (const line of text.split('\n')) {
        out.push(
          new Paragraph({
            children: [new TextRun({ text: line || ' ', font: 'Courier New', size: 18 })],
            shading: { type: ShadingType.CLEAR, fill: 'F1F5F9' },
          }),
        );
      }
    } else if (node.type === 'bulletList' || node.type === 'orderedList') {
      for (const li of node.content ?? []) {
        const text = (li.content ?? [])
          .flatMap((p) => (p.content ?? []).map((c) => c.text ?? ''))
          .join('');
        out.push(new Paragraph({ text, bullet: { level: 0 }, spacing: { after: 40 } }));
      }
    } else if (Array.isArray(node.content)) {
      for (const c of node.content) walk(c);
    }
  };

  for (const child of doc.content) walk(child);
  return out;
}

export async function buildCandidateReportBlob(
  assessment: Assessment,
  candidate: Candidate,
  questions: Question[],
  answers: Record<string, Answer>,
  marks: Record<string, Mark>,
  keys: Record<string, AnswerKey>,
  options: CandidateReportOptions,
): Promise<Blob> {
  const totals = sectionTotals(questions, marks);
  const elapsed = elapsedSeconds(candidate.started_at, candidate.submitted_at);

  const children: (Paragraph | Table)[] = [
    new Paragraph({
      text: `${assessment.title} — Candidate Review Report`,
      heading: HeadingLevel.HEADING_1,
      spacing: { after: 120 },
    }),
    new Paragraph({
      children: [
        new TextRun({ text: 'Candidate: ', bold: true }),
        new TextRun(`${candidate.full_name || candidate.email} (${candidate.email})`),
      ],
    }),
    new Paragraph({
      children: [
        new TextRun({ text: 'Recruitment Cycle: ', bold: true }),
        new TextRun(`${assessment.cycle_name}  |  `),
        new TextRun({ text: 'Status: ', bold: true }),
        new TextRun(`${candidate.status}  |  `),
        new TextRun({ text: 'Total Score: ', bold: true }),
        new TextRun(`${totals.total} / ${totals.max}`),
      ],
    }),
    new Paragraph({
      children: [
        new TextRun({ text: 'Active Time: ', bold: true }),
        new TextRun(`${formatDuration(candidate.active_seconds)}  |  `),
        new TextRun({ text: 'Elapsed Time: ', bold: true }),
        new TextRun(`${elapsed !== null ? formatDuration(elapsed) : '—'}  |  `),
        new TextRun({ text: 'Submitted: ', bold: true }),
        new TextRun(formatDateTime(candidate.submitted_at)),
      ],
      spacing: { after: 200 },
    }),
  ];

  // Section score summary table
  const summaryRows = [
    new TableRow({
      children: ['Section', 'Score', 'Max'].map(
        (h) =>
          new TableCell({
            shading: { type: ShadingType.CLEAR, fill: 'E2E8F0' },
            children: [new Paragraph({ children: [new TextRun({ text: h, bold: true })] })],
          }),
      ),
    }),
    ...[...totals.sections.entries()].map(
      ([sec, val]) =>
        new TableRow({
          children: [
            new TableCell({ children: [new Paragraph(`${sec}: ${val.title}`)] }),
            new TableCell({ children: [new Paragraph(String(Math.round(val.score * 10) / 10))] }),
            new TableCell({ children: [new Paragraph(String(val.max))] }),
          ],
        }),
    ),
  ];
  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: {
        top: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
        bottom: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
        left: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
        right: { style: BorderStyle.SINGLE, size: 1, color: 'CBD5E1' },
        insideHorizontal: { style: BorderStyle.SINGLE, size: 1, color: 'E2E8F0' },
        insideVertical: { style: BorderStyle.SINGLE, size: 1, color: 'E2E8F0' },
      },
      rows: summaryRows,
    }),
  );

  // Per-question breakdown
  for (const q of questions) {
    const ans = answers[q.id];
    const mark = marks[q.id];
    const key = keys[q.id];
    const eff = effectiveScore(mark);

    children.push(
      new Paragraph({
        text: `${q.id}. ${q.title} (${eff} / ${q.max_score})`,
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 260, after: 80 },
      }),
      ...markdownToParagraphs(q.prompt_md),
      new Paragraph({
        children: [new TextRun({ text: 'Candidate Answer', bold: true })],
        spacing: { before: 120, after: 60 },
      }),
    );

    if (ans?.code?.trim()) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: `Code (${ans.code_language.toUpperCase()}):`, italics: true })],
        }),
      );
      for (const line of ans.code.split('\n')) {
        children.push(
          new Paragraph({
            children: [new TextRun({ text: line || ' ', font: 'Courier New', size: 18 })],
            shading: { type: ShadingType.CLEAR, fill: 'F1F5F9' },
          }),
        );
      }
    }

    const diagramUrl = options.renderedDiagrams?.[q.id] ?? ans?.diagram_png ?? null;
    if (diagramUrl) {
      const pngBytes = dataUrlToUint8Array(diagramUrl);
      if (pngBytes) {
        children.push(
          new Paragraph({
            children: [
              new ImageRun({
                data: pngBytes,
                transformation: { width: 540, height: 340 },
                type: 'png',
              }),
            ],
            spacing: { before: 80, after: 80 },
          }),
        );
      }
    }

    const textParas = tiptapToParagraphs(ans?.rich_text_json);
    if (textParas.length) {
      children.push(...textParas);
    } else if (!ans?.code?.trim() && !diagramUrl) {
      children.push(new Paragraph({ children: [new TextRun({ text: '(No answer provided)', italics: true })] }));
    }

    if (options.includeRubric && mark?.rubric_hits?.length) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: 'Keyword Rubric Checks:', bold: true })],
          spacing: { before: 100, after: 40 },
        }),
      );
      for (const h of mark.rubric_hits) {
        children.push(
          new Paragraph({
            text: `${h.matched ? '✓' : '✗'} ${h.label} (${h.matched ? h.points : 0}/${h.points})`,
            bullet: { level: 0 },
          }),
        );
      }
    }

    if (mark?.reviewer_comment?.trim()) {
      children.push(
        new Paragraph({
          children: [
            new TextRun({ text: 'Reviewer Comment: ', bold: true }),
            new TextRun(mark.reviewer_comment.trim()),
          ],
          spacing: { before: 80, after: 60 },
        }),
      );
    }

    if (options.includeModelAnswers && key?.model_answer_md) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: 'Model Answer:', bold: true })],
          spacing: { before: 100, after: 40 },
        }),
        ...markdownToParagraphs(key.model_answer_md),
      );
    }
  }

  const doc = new Document({ sections: [{ children }] });
  return Packer.toBlob(doc);
}

export async function buildSummaryReportBlob(
  title: string,
  candidates: Candidate[],
  questionsByAssessment: Record<string, Question[]>,
  marksByCandidate: Record<string, Record<string, Mark>>,
  assessmentsById: Record<string, Assessment | undefined>,
): Promise<Blob> {
  const { rows, sectionCodes } = rankSummary(candidates, questionsByAssessment, marksByCandidate, assessmentsById);

  const headers = ['Rank', 'Candidate', 'Cycle / Variation', 'Status', ...sectionCodes.map((s) => `Sec ${s}`), 'Total', 'Active', 'Elapsed'];

  const tableRows = [
    new TableRow({
      children: headers.map(
        (h) =>
          new TableCell({
            shading: { type: ShadingType.CLEAR, fill: 'E2E8F0' },
            children: [new Paragraph({ children: [new TextRun({ text: h, bold: true, size: 18 })] })],
          }),
      ),
    }),
    ...rows.map(
      (r) =>
        new TableRow({
          children: [
            r.rank !== null ? String(r.rank) : '—',
            `${r.candidate.full_name || r.candidate.email}\n${r.candidate.email}`,
            `${r.cycleName} — ${r.assessmentTitle}`,
            r.candidate.status,
            ...sectionCodes.map((s) => (r.sectionScores[s] === null ? '—' : String(r.sectionScores[s]))),
            r.hasMarks && r.total !== null ? `${r.total}/${r.maxTotal}` : 'not marked',
            formatDuration(r.candidate.active_seconds),
            r.elapsed !== null ? formatDuration(r.elapsed) : '—',
          ].map((val) => new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: val, size: 18 })] })] })),
        }),
    ),
  ];

  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({ text: title, heading: HeadingLevel.HEADING_1, spacing: { after: 140 } }),
          new Paragraph({
            text: `Generated ${formatDateTime(new Date().toISOString())} · ${rows.length} candidate(s)`,
            spacing: { after: 180 },
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: tableRows,
          }),
        ],
      },
    ],
  });
  return Packer.toBlob(doc);
}
