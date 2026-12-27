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
import type { Answer, AnswerKey, Assessment, Candidate, Mark, Question } from '../types';
import {
  describeAnswerTimestamp,
  elapsedSeconds,
  formatDateTime,
  formatDateTimeExactSgt,
  formatDuration,
} from '../format';
import { hasDiagramContent } from '../diagram/diagramScene';
import { effectiveScore, sectionTotals } from './marking';
import { rankSummary } from './candidateRanking';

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
const MAX_DOCX_BLOCKS = 4_000;
const MAX_TOTAL_CODE_LINES = 3_000;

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

function codeLinesToParagraphs(code: string, maxLines = MAX_CODE_LINES): Paragraph[] {
  const lines = code.split('\n');
  const limit = Math.max(0, Math.min(MAX_CODE_LINES, maxLines));
  const capped = lines.slice(0, limit);
  const out = capped.map(
    (line) =>
      new Paragraph({
        children: [new TextRun({ text: line || ' ', font: 'Courier New', size: 18 })],
        shading: { type: ShadingType.CLEAR, fill: 'F1F5F9' },
        spacing: { before: 0, after: 20 },
      }),
  );
  if (lines.length > limit) {
    out.push(
      new Paragraph({
        children: [
          new TextRun({
            text: `… (${lines.length - limit} additional line(s) truncated in Word export)`,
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
  let blockCount = 0;
  let codeLinesUsed = 0;
  let truncated = false;

  const pushBlock = (target: (Paragraph | Table)[], block: Paragraph | Table): boolean => {
    if (blockCount >= MAX_DOCX_BLOCKS) {
      truncated = true;
      return false;
    }
    blockCount += 1;
    target.push(block);
    return true;
  };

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

  const renderList = (
    listNode: JSONContent,
    listLevel: number,
    depth: number,
    target: (Paragraph | Table)[],
    allowTables: boolean,
  ) => {
    if (depth > MAX_TIPTAP_DEPTH || blockCount >= MAX_DOCX_BLOCKS || !Array.isArray(listNode.content)) return;
    const clampedLevel = Math.min(4, Math.max(0, listLevel));
    const isOrdered = listNode.type === 'orderedList';
    let itemNum = Number(listNode.attrs?.start) || 1;
    for (const rawLi of listNode.content) {
      if (blockCount >= MAX_DOCX_BLOCKS) {
        truncated = true;
        return;
      }
      if (!rawLi || typeof rawLi !== 'object') continue;
      const li = rawLi as JSONContent;
      const liChildren = Array.isArray(li.content) ? li.content : [];
      let firstPara = true;
      for (const child of liChildren) {
        if (blockCount >= MAX_DOCX_BLOCKS) {
          truncated = true;
          return;
        }
        if (!child || typeof child !== 'object') continue;
        if (child.type === 'paragraph') {
          const runs = runsFromInline(child.content);
          const prefix = isOrdered && firstPara ? [new TextRun({ text: `${itemNum}. `, bold: false })] : [];
          firstPara = false;
          pushBlock(
            target,
            new Paragraph({
              children: [...prefix, ...(runs.length ? runs : [new TextRun('')])],
              ...(isOrdered ? { indent: { left: 360 * (clampedLevel + 1) } } : { bullet: { level: clampedLevel } }),
              spacing: { after: 40 },
            }),
          );
        } else if (child.type === 'bulletList' || child.type === 'orderedList') {
          renderList(child, listLevel + 1, depth + 1, target, allowTables);
        } else {
          walk(child, depth + 1, target, allowTables);
        }
      }
      itemNum += 1;
    }
  };

  const renderTable = (tableNode: JSONContent, depth: number, target: (Paragraph | Table)[]) => {
    if (depth > MAX_TIPTAP_DEPTH || blockCount >= MAX_DOCX_BLOCKS) return;
    const rows: TableRow[] = [];
    for (const rawRow of Array.isArray(tableNode.content) ? tableNode.content : []) {
      if (blockCount >= MAX_DOCX_BLOCKS) {
        truncated = true;
        break;
      }
      if (!rawRow || typeof rawRow !== 'object') continue;
      const rowNode = rawRow as JSONContent;
      if (rowNode.type !== 'tableRow' || !Array.isArray(rowNode.content)) continue;
      const cells: TableCell[] = [];
      for (const rawCell of rowNode.content) {
        if (!rawCell || typeof rawCell !== 'object') continue;
        const cellNode = rawCell as JSONContent;
        const isHeader = cellNode.type === 'tableHeader';
        const cellBlocks: (Paragraph | Table)[] = [];
        for (const child of Array.isArray(cellNode.content) ? cellNode.content : []) {
          walk(child, depth + 1, cellBlocks, false);
        }
        const cellParas = cellBlocks.filter((b): b is Paragraph => b instanceof Paragraph);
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
      pushBlock(target, new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows }));
    }
  };

  const walk = (rawNode: unknown, depth: number, target: (Paragraph | Table)[], allowTables: boolean) => {
    if (!rawNode || typeof rawNode !== 'object' || depth > MAX_TIPTAP_DEPTH) return;
    if (blockCount >= MAX_DOCX_BLOCKS) {
      truncated = true;
      return;
    }
    const node = rawNode as JSONContent;
    if (node.type === 'text' && typeof node.text === 'string' && node.text.trim()) {
      const runs = runsFromInline([node]);
      pushBlock(target, new Paragraph({ children: runs, spacing: { after: 80 } }));
    } else if (node.type === 'paragraph') {
      const runs = runsFromInline(node.content);
      pushBlock(target, new Paragraph({ children: runs.length ? runs : [new TextRun('')], spacing: { after: 80 } }));
    } else if (node.type === 'heading') {
      const runs = runsFromInline(node.content);
      pushBlock(target, new Paragraph({ children: runs, heading: HeadingLevel.HEADING_4, spacing: { before: 100, after: 40 } }));
    } else if (node.type === 'codeBlock') {
      const text = Array.isArray(node.content)
        ? node.content.map((c) => (c && typeof c === 'object' && typeof c.text === 'string' ? c.text : '')).join('')
        : '';
      const remainingLines = Math.max(0, MAX_TOTAL_CODE_LINES - codeLinesUsed);
      const paras = codeLinesToParagraphs(text, remainingLines);
      codeLinesUsed += Math.min(text.split('\n').length, remainingLines);
      for (const p of paras) {
        if (!pushBlock(target, p)) break;
      }
    } else if (node.type === 'bulletList' || node.type === 'orderedList') {
      renderList(node, 0, depth + 1, target, allowTables);
    } else if (node.type === 'table' && allowTables) {
      renderTable(node, depth + 1, target);
    } else if (Array.isArray(node.content)) {
      for (const c of node.content) {
        if (blockCount >= MAX_DOCX_BLOCKS) {
          truncated = true;
          break;
        }
        walk(c, depth + 1, target, allowTables);
      }
    }
  };

  for (const child of doc.content) {
    if (blockCount >= MAX_DOCX_BLOCKS) {
      truncated = true;
      break;
    }
    walk(child, 0, out, true);
  }
  if (truncated) {
    out.push(
      new Paragraph({
        children: [
          new TextRun({
            text: '… (additional content truncated in Word export to stay within document safety limits)',
            italics: true,
            size: 18,
          }),
        ],
      }),
    );
  }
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
        new TextRun({ text: 'Started: ', bold: true }),
        new TextRun(`${formatDateTimeExactSgt(candidate.started_at)}  |  `),
        new TextRun({ text: 'Submitted: ', bold: true }),
        new TextRun(formatDateTimeExactSgt(candidate.submitted_at)),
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
    const answerTs = describeAnswerTimestamp(ans);

    children.push(
      new Paragraph({
        text: `${q.id}. ${q.title} (${eff} / ${q.max_score})`,
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 260, after: 80 },
      }),
      ...markdownToBlocks(q.prompt_md),
      new Paragraph({
        children: [
          new TextRun({ text: 'Candidate Answer', bold: true }),
          ...(answerTs
            ? [
                new TextRun({
                  text: `  (${answerTs.inlineSummary})`,
                  italics: true,
                  size: 18,
                  color: '475569',
                }),
              ]
            : []),
        ],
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
    const hasDiagram = hasDiagramContent(ans?.diagram_scene);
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
    } else if (hasDiagram) {
      children.push(
        new Paragraph({
          children: [
            new TextRun({
              text: '(Diagram present — preview image could not be rendered in Word export; inspect in Review Portal.)',
              italics: true,
            }),
          ],
          spacing: { before: 80, after: 80 },
        }),
      );
    }

    const textBlocks = tiptapToBlocks(ans?.rich_text_json);
    if (textBlocks.length) {
      children.push(...textBlocks);
    } else if (!ans?.code?.trim() && !diagramUrl && !hasDiagram) {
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
              r.hasMarks && r.total !== null
                ? `${r.total}/${r.maxTotal}${r.hasCompleteMarks ? '' : ' (partial)'}`
                : 'not marked',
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
