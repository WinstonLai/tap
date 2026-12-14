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

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function hasPngSignature(bytes: Uint8Array): boolean {
  if (bytes.length < PNG_MAGIC.length) return false;
  for (let i = 0; i < PNG_MAGIC.length; i++) {
    if (bytes[i] !== PNG_MAGIC[i]) return false;
  }
  return true;
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array | null {
  const match = dataUrl.match(/^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) return null;
  const b64 = match[1].replace(/\s+/g, '');
  try {
    let bytes: Uint8Array;
    if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(b64, 'base64');
      bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    } else {
      const binary = atob(b64);
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    }
    return hasPngSignature(bytes) ? bytes : null;
  } catch {
    return null;
  }
}

const MAX_CODE_LINES = 1_500;

function readPngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  // PNG IHDR chunk: bytes 12..15 = 'IHDR', bytes 16..19 = width, bytes 20..23 = height (big-endian)
  if (bytes.length < 24) return null;
  if (bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const w = view.getUint32(16, false);
  const h = view.getUint32(20, false);
  if (!w || !h) return null;
  return { width: w, height: h };
}

function fitImageDimensions(bytes: Uint8Array, maxW = 540, maxH = 380): { width: number; height: number } {
  const dim = readPngDimensions(bytes);
  if (!dim) return { width: maxW, height: 340 };
  const scale = Math.min(maxW / dim.width, maxH / dim.height, 1);
  return {
    width: Math.max(40, Math.round(dim.width * scale)),
    height: Math.max(40, Math.round(dim.height * scale)),
  };
}

function codeLinesToParagraphs(code: string): Paragraph[] {
  const lines = code.split('\n');
  const capped = lines.slice(0, MAX_CODE_LINES);
  const out = capped.map(
    (line) =>
      new Paragraph({
        children: [new TextRun({ text: line || ' ', font: 'Courier New', size: 18 })],
        shading: { type: ShadingType.CLEAR, fill: 'F1F5F9' },
        spacing: { before: 0, after: 20 },
      }),
  );
  if (lines.length > MAX_CODE_LINES) {
    out.push(
      new Paragraph({
        children: [
          new TextRun({
            text: `… (${lines.length - MAX_CODE_LINES} additional line(s) truncated in Word export)`,
            italics: true,
            size: 18,
          }),
        ],
      }),
    );
  }
  return out;
}

function markdownToBlocks(md: string): (Paragraph | Table)[] {
  const out: (Paragraph | Table)[] = [];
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
      out.push(...codeLinesToParagraphs(c.text));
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
    } else if (tok.type === 'table') {
      const t = tok as Tokens.Table;
      const rows: TableRow[] = [];
      if (Array.isArray(t.header) && t.header.length) {
        rows.push(
          new TableRow({
            children: t.header.map(
              (cell) =>
                new TableCell({
                  shading: { type: ShadingType.CLEAR, fill: 'E2E8F0' },
                  children: [new Paragraph({ children: [new TextRun({ text: cell.text ?? '', bold: true, size: 18 })] })],
                }),
            ),
          }),
        );
      }
      for (const row of t.rows ?? []) {
        rows.push(
          new TableRow({
            children: row.map(
              (cell) =>
                new TableCell({
                  children: [new Paragraph({ children: [new TextRun({ text: cell.text ?? '', size: 18 })] })],
                }),
            ),
          }),
        );
      }
      if (rows.length) {
        out.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows }));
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

const MAX_TIPTAP_DEPTH = 40;

function tiptapToBlocks(doc: JSONContent | null | undefined): (Paragraph | Table)[] {
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.content)) return [];
  const out: (Paragraph | Table)[] = [];

  const runsFromInline = (nodes?: unknown): TextRun[] => {
    const runs: TextRun[] = [];
    if (!Array.isArray(nodes)) return runs;
    for (const raw of nodes) {
      if (!raw || typeof raw !== 'object') continue;
      const n = raw as JSONContent;
      if (n.type === 'text' && typeof n.text === 'string') {
        const marks = new Set<string>();
        if (Array.isArray(n.marks)) {
          for (const m of n.marks) {
            if (m && typeof m === 'object' && typeof m.type === 'string') {
              marks.add(m.type);
            }
          }
        }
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

  const renderList = (listNode: JSONContent, listLevel: number, depth: number) => {
    if (depth > MAX_TIPTAP_DEPTH || !Array.isArray(listNode.content)) return;
    const clampedLevel = Math.min(4, Math.max(0, listLevel));
    for (const rawLi of listNode.content) {
      if (!rawLi || typeof rawLi !== 'object') continue;
      const li = rawLi as JSONContent;
      const liChildren = Array.isArray(li.content) ? li.content : [];
      for (const child of liChildren) {
        if (!child || typeof child !== 'object') continue;
        if (child.type === 'paragraph') {
          const runs = runsFromInline(child.content);
          out.push(
            new Paragraph({
              children: runs.length ? runs : [new TextRun('')],
              bullet: { level: clampedLevel },
              spacing: { after: 40 },
            }),
          );
        } else if (child.type === 'bulletList' || child.type === 'orderedList') {
          renderList(child, listLevel + 1, depth + 1);
        } else {
          walk(child, depth + 1);
        }
      }
    }
  };

  const renderTable = (tableNode: JSONContent) => {
    const rows: TableRow[] = [];
    for (const rawRow of Array.isArray(tableNode.content) ? tableNode.content : []) {
      if (!rawRow || typeof rawRow !== 'object') continue;
      const rowNode = rawRow as JSONContent;
      if (rowNode.type !== 'tableRow' || !Array.isArray(rowNode.content)) continue;
      const cells: TableCell[] = [];
      for (const rawCell of rowNode.content) {
        if (!rawCell || typeof rawCell !== 'object') continue;
        const cellNode = rawCell as JSONContent;
        const isHeader = cellNode.type === 'tableHeader';
        const cellParas: Paragraph[] = [];
        for (const p of Array.isArray(cellNode.content) ? cellNode.content : []) {
          if (p && typeof p === 'object' && p.type === 'paragraph') {
            const runs = runsFromInline(p.content);
            cellParas.push(
              new Paragraph({
                children: runs.length ? runs : [new TextRun('')],
              }),
            );
          }
        }
        cells.push(
          new TableCell({
            ...(isHeader ? { shading: { type: ShadingType.CLEAR, fill: 'E2E8F0' } } : {}),
            children: cellParas.length ? cellParas : [new Paragraph('')],
          }),
        );
      }
      if (cells.length) rows.push(new TableRow({ children: cells }));
    }
    if (rows.length) {
      out.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows }));
    }
  };

  const walk = (rawNode: unknown, depth: number) => {
    if (!rawNode || typeof rawNode !== 'object' || depth > MAX_TIPTAP_DEPTH) return;
    const node = rawNode as JSONContent;
    if (node.type === 'paragraph') {
      const runs = runsFromInline(node.content);
      out.push(new Paragraph({ children: runs.length ? runs : [new TextRun('')], spacing: { after: 80 } }));
    } else if (node.type === 'heading') {
      const runs = runsFromInline(node.content);
      out.push(new Paragraph({ children: runs, heading: HeadingLevel.HEADING_4, spacing: { before: 100, after: 40 } }));
    } else if (node.type === 'codeBlock') {
      const text = Array.isArray(node.content)
        ? node.content.map((c) => (c && typeof c === 'object' && typeof c.text === 'string' ? c.text : '')).join('')
        : '';
      out.push(...codeLinesToParagraphs(text));
    } else if (node.type === 'bulletList' || node.type === 'orderedList') {
      renderList(node, 0, depth + 1);
    } else if (node.type === 'table') {
      renderTable(node);
    } else if (Array.isArray(node.content)) {
      for (const c of node.content) walk(c, depth + 1);
    }
  };

  for (const child of doc.content) walk(child, 0);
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
      ...markdownToBlocks(q.prompt_md),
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
        ...codeLinesToParagraphs(ans.code),
      );
    }

    // Never fall back to untrusted candidate-stored `ans.diagram_png`; use only reviewer-rendered PNGs
    const diagramUrl = options.renderedDiagrams?.[q.id] ?? null;
    if (diagramUrl) {
      const pngBytes = dataUrlToUint8Array(diagramUrl);
      if (pngBytes) {
        children.push(
          new Paragraph({
            children: [
              new ImageRun({
                data: pngBytes,
                transformation: fitImageDimensions(pngBytes),
                type: 'png',
              }),
            ],
            spacing: { before: 80, after: 80 },
          }),
        );
      }
    }

    const textBlocks = tiptapToBlocks(ans?.rich_text_json);
    if (textBlocks.length) {
      children.push(...textBlocks);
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
        const fallbackNote = h.matchedViaFallback ? ' [matched in notes, not code]' : '';
        children.push(
          new Paragraph({
            text: `${h.matched ? '✓' : '✗'} ${h.label} (${h.matched ? h.points : 0}/${h.points})${fallbackNote}`,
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
        ...markdownToBlocks(key.model_answer_md),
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
  const { rows, sectionCodes, isCrossVariation } = rankSummary(
    candidates,
    questionsByAssessment,
    marksByCandidate,
    assessmentsById,
  );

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
            new TableCell({
              children: [new Paragraph({ children: [new TextRun({ text: r.rank !== null ? String(r.rank) : '—', size: 18 })] })],
            }),
            new TableCell({
              children: [
                new Paragraph({
                  children: [
                    new TextRun({ text: r.candidate.full_name || r.candidate.email, bold: true, size: 18 }),
                    ...(r.candidate.full_name
                      ? [new TextRun({ break: 1 }), new TextRun({ text: r.candidate.email, size: 16 })]
                      : []),
                  ],
                }),
              ],
            }),
            ...[
              `${r.cycleName} — ${r.assessmentTitle}`,
              r.candidate.status,
              ...sectionCodes.map((s) => (r.sectionScores[s] === null ? '—' : String(r.sectionScores[s]))),
              r.hasMarks && r.total !== null ? `${r.total}/${r.maxTotal}` : 'not marked',
              formatDuration(r.candidate.active_seconds),
              r.elapsed !== null ? formatDuration(r.elapsed) : '—',
            ].map((val) => new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: val, size: 18 })] })] })),
          ],
        }),
    ),
  ];

  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({ text: title, heading: HeadingLevel.HEADING_1, spacing: { after: 140 } }),
          new Paragraph({
            text: `Generated ${formatDateTime(new Date().toISOString())} · ${rows.length} candidate(s)${
              isCrossVariation ? ' · Cross-variation view (ranks suppressed; filter to one variation to rank)' : ''
            }`,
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
