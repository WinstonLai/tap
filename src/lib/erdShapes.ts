// Pure ERD & Star Schema shape/connector builders for Excalidraw.
// Generates grouped ERD table cards (Entity / Fact / Dimension) and native Crow's Foot connectors
// using standard Excalidraw elements so text stays readable by auto-marking & PNG snapshots.

import type { ExcalidrawElementSkeleton } from '@excalidraw/excalidraw/data/transform';
import type { Arrowhead, ExcalidrawTextElement } from '@excalidraw/excalidraw/element/types';

export type ErdTableKind = 'entity' | 'fact' | 'dimension';
export type ErdKeyKind = '' | 'PK' | 'FK' | 'PK, FK';
export type CrowFootCardinality = 'one_to_one' | 'one_to_many' | 'zero_or_many' | 'many_to_many';

export interface ErdColumn {
  name: string;
  type?: string;
  key?: ErdKeyKind;
}

export interface ErdTableSpec {
  name: string;
  kind: ErdTableKind;
  columns: ErdColumn[];
}

export interface CanvasErdTable {
  id: string;
  name: string;
  kind: ErdTableKind;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CrowFootPreset {
  id: CrowFootCardinality;
  shortLabel: string;
  label: string;
  description: string;
  startArrowhead: Arrowhead;
  endArrowhead: Arrowhead;
  defaultText: string;
}

export const CROWFOOT_PRESETS: readonly CrowFootPreset[] = [
  {
    id: 'one_to_one',
    shortLabel: '1 : 1',
    label: 'One-to-One (1 : 1)',
    description: 'Exactly one to exactly one',
    startArrowhead: 'crowfoot_one',
    endArrowhead: 'crowfoot_one',
    defaultText: '1:1',
  },
  {
    id: 'one_to_many',
    shortLabel: '1 : 1..N',
    label: 'One-to-Many (1 : 1..N)',
    description: 'One parent to one or more children',
    startArrowhead: 'crowfoot_one',
    endArrowhead: 'crowfoot_one_or_many',
    defaultText: '1:N',
  },
  {
    id: 'zero_or_many',
    shortLabel: '1 : 0..N',
    label: 'One-to-Zero-or-Many (1 : 0..N)',
    description: 'One parent to zero or more children',
    startArrowhead: 'crowfoot_one',
    endArrowhead: 'crowfoot_many',
    defaultText: '1:0..N',
  },
  {
    id: 'many_to_many',
    shortLabel: 'M : N',
    label: 'Many-to-Many (M : N)',
    description: 'Many to many relationship',
    startArrowhead: 'crowfoot_many',
    endArrowhead: 'crowfoot_many',
    defaultText: 'M:N',
  },
] as const;

export const ERD_TABLE_STYLES: Record<
  ErdTableKind,
  { label: string; headerPrefix: string; headerBg: string; border: string; headerText: string }
> = {
  entity: {
    label: 'Entity Table',
    headerPrefix: '',
    headerBg: '#2d343c',
    border: '#2d343c',
    headerText: '#ffffff',
  },
  fact: {
    label: 'Fact Table',
    headerPrefix: 'FACT · ',
    headerBg: '#312e81',
    border: '#312e81',
    headerText: '#ffffff',
  },
  dimension: {
    label: 'Dimension Table',
    headerPrefix: 'DIM · ',
    headerBg: '#0c4a6e',
    border: '#0c4a6e',
    headerText: '#ffffff',
  },
};

export function defaultColumnsForKind(kind: ErdTableKind): ErdColumn[] {
  if (kind === 'fact') {
    return [
      { key: 'PK', name: 'activity_fact_id', type: 'BIGINT' },
      { key: 'FK', name: 'user_sk', type: 'INT' },
      { key: 'FK', name: 'date_sk', type: 'INT' },
      { key: '', name: 'step_count', type: 'INT' },
      { key: '', name: 'mvpa_mins', type: 'INT' },
    ];
  }
  if (kind === 'dimension') {
    return [
      { key: 'PK', name: 'user_sk', type: 'INT' },
      { key: '', name: 'user_id', type: 'VARCHAR' },
      { key: '', name: 'planning_area', type: 'VARCHAR' },
      { key: '', name: 'effective_from', type: 'DATE' },
      { key: '', name: 'is_current', type: 'BOOLEAN' },
    ];
  }
  return [
    { key: 'PK', name: 'user_id', type: 'VARCHAR' },
    { key: '', name: 'age', type: 'INT' },
    { key: '', name: 'planning_area', type: 'VARCHAR' },
    { key: '', name: 'joined_date', type: 'DATE' },
  ];
}

export function formatErdFieldLine(col: ErdColumn): string {
  const name = col.name.trim();
  const type = (col.type ?? '').trim();
  return type ? `${name} : ${type}` : name;
}

export function formatErdColumnLine(col: ErdColumn): string {
  const field = formatErdFieldLine(col);
  const keyTag = col.key ? `[${col.key}]`.padEnd(8, ' ') : '        ';
  return `${keyTag}${field}`;
}

/** Parses quick multiline text like `PK user_id VARCHAR` or `FK device_id : VARCHAR` into structured columns. */
export function parseColumnsText(raw: string): ErdColumn[] {
  const out: ErdColumn[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    let rest = line;
    let key: ErdKeyKind = '';
    const keyMatch = rest.match(/^\[?(PK\s*,\s*FK\d*|FK\d*\s*,\s*PK|PK|FK\d*)\]?[\s:]+(.+)$/i);
    if (keyMatch) {
      const k = keyMatch[1].toUpperCase().replace(/\s+/g, '');
      key = k.includes('PK') && k.includes('FK') ? 'PK, FK' : k === 'PK' ? 'PK' : 'FK';
      rest = keyMatch[2].trim();
    }
    const colonParts = rest.split(/\s*:\s*/);
    if (colonParts.length >= 2) {
      out.push({ key, name: colonParts[0].trim(), type: colonParts.slice(1).join(':').trim() });
    } else {
      const wsParts = rest.split(/\s+/);
      out.push({ key, name: wsParts[0], type: wsParts.slice(1).join(' ') });
    }
  }
  return out.filter((c) => c.name.length > 0);
}

/** Picks a non-overlapping (x, y) grid position for a newly inserted ERD table. */
export function findNextTablePosition(
  existingElements: readonly Record<string, unknown>[],
  width = 270,
  height = 200,
): { x: number; y: number } {
  const active = existingElements.filter((el) => el && !el.isDeleted && typeof el.x === 'number' && typeof el.y === 'number');
  const boxes = active.map((el) => ({
    x1: Number(el.x),
    y1: Number(el.y),
    x2: Number(el.x) + Math.max(20, Number(el.width) || 40),
    y2: Number(el.y) + Math.max(20, Number(el.height) || 40),
  }));

  const colWidth = Math.max(width, 280) + 70;
  const rowHeight = Math.max(height, 220) + 60;
  const pad = 20;

  for (let row = 0; row < 20; row++) {
    for (let col = 0; col < 3; col++) {
      const x = 80 + col * colWidth;
      const y = 80 + row * rowHeight;
      const overlaps = boxes.some(
        (b) => x < b.x2 + pad && x + width + pad > b.x1 && y < b.y2 + pad && y + height + pad > b.y1,
      );
      if (!overlaps) return { x, y };
    }
  }
  return { x: 80 + boxes.length * 30, y: 80 + boxes.length * 30 };
}

function makeId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

const ERD_FONT_FAMILY = 2; // Helvetica (clean sans-serif)
const HEADER_FONT_SIZE = 15;
const BODY_FONT_SIZE = 13;
const ROW_LINE_HEIGHT = 1.75 as ExcalidrawTextElement['lineHeight'];
const ROW_HEIGHT_PX = BODY_FONT_SIZE * ROW_LINE_HEIGHT; // 22.75px exact line pitch
const HEADER_HEIGHT = 36;
const PK_PAD_Y = 6;
const ATTR_PAD_Y = 8;
const FIELD_PAD_X = 12;

/**
 * Builds grouped Excalidraw element skeletons for a crisp ERD / Star Schema table card:
 * - Perfect sharp rectangles (no rounded corners)
 * - Solid-fill dark header bar with centered white entity title
 * - Two-column table body: standalone PK/FK column on the left, data field names on the right
 * - Horizontal divider separating PK row(s) from FK & non-key attribute rows
 */
export function buildErdTableSkeletons(
  spec: ErdTableSpec,
  pos: { x: number; y: number },
  idPrefix?: string,
): { groupId: string; containerId: string; width: number; height: number; skeletons: ExcalidrawElementSkeleton[] } {
  const style = ERD_TABLE_STYLES[spec.kind];
  const tableName = spec.name.trim() || (spec.kind === 'fact' ? 'fact_table' : spec.kind === 'dimension' ? 'dim_table' : 'entity_table');
  const headerText = `${style.headerPrefix}${tableName}`;
  const validCols = spec.columns.filter((c) => c.name.trim().length > 0);
  const effectiveCols: ErdColumn[] = validCols.length > 0 ? validCols : [{ key: 'PK', name: 'id', type: 'BIGINT' }];

  const pkCols = effectiveCols.filter((c) => c.key === 'PK' || c.key === 'PK, FK');
  const attrCols = effectiveCols.filter((c) => c.key !== 'PK' && c.key !== 'PK, FK');

  const hasWideKey = effectiveCols.some((c) => c.key === 'PK, FK');
  const keyColWidth = hasWideKey ? 64 : 50;
  const longestField = effectiveCols.reduce((max, c) => Math.max(max, formatErdFieldLine(c).length), 0);
  const fieldColWidth = Math.max(170, Math.ceil(longestField * 8.2 + FIELD_PAD_X + 18));
  const width = Math.max(240, Math.min(480, Math.max(Math.ceil(headerText.length * 9.5 + 36), keyColWidth + fieldColWidth)));

  const pkSectionHeight = pkCols.length > 0 ? Math.round(pkCols.length * ROW_HEIGHT_PX + PK_PAD_Y * 2) : 0;
  const attrSectionHeight = attrCols.length > 0 ? Math.round(attrCols.length * ROW_HEIGHT_PX + ATTR_PAD_Y * 2) : 0;
  const bodyHeight = pkSectionHeight + attrSectionHeight;
  const height = HEADER_HEIGHT + bodyHeight;

  const base = idPrefix || makeId('erd');
  const groupId = `${base}-grp`;
  const containerId = `${base}-card`;
  const headerId = `${base}-hdr`;
  const titleId = `${base}-title`;
  const colDividerId = `${base}-col-div`;
  const pkDividerId = `${base}-pk-div`;
  const pkKeysId = `${base}-pk-keys`;
  const pkFieldsId = `${base}-pk-fields`;
  const attrKeysId = `${base}-attr-keys`;
  const attrFieldsId = `${base}-attr-fields`;

  const skeletons: ExcalidrawElementSkeleton[] = [
    {
      type: 'rectangle',
      id: containerId,
      x: pos.x,
      y: pos.y,
      width,
      height,
      backgroundColor: '#ffffff',
      fillStyle: 'solid',
      strokeColor: style.border,
      strokeWidth: 2,
      roughness: 0,
      roundness: null,
      groupIds: [groupId],
      customData: { erdTable: true, tableName, tableKind: spec.kind },
    },
    {
      type: 'rectangle',
      id: headerId,
      x: pos.x,
      y: pos.y,
      width,
      height: HEADER_HEIGHT,
      backgroundColor: style.headerBg,
      fillStyle: 'solid',
      strokeColor: style.border,
      strokeWidth: 2,
      roughness: 0,
      roundness: null,
      groupIds: [groupId],
    },
    {
      type: 'text',
      id: titleId,
      x: pos.x + width / 2,
      y: pos.y + HEADER_HEIGHT / 2,
      text: headerText,
      fontSize: HEADER_FONT_SIZE,
      fontFamily: ERD_FONT_FAMILY,
      strokeColor: style.headerText,
      textAlign: 'center',
      verticalAlign: 'middle',
      groupIds: [groupId],
    },
    {
      type: 'line',
      id: colDividerId,
      x: pos.x + keyColWidth,
      y: pos.y + HEADER_HEIGHT,
      width: 0,
      height: bodyHeight,
      points: [
        [0, 0],
        [0, bodyHeight],
      ],
      strokeColor: style.border,
      strokeWidth: 1,
      roughness: 0,
      roundness: null,
      groupIds: [groupId],
    },
  ];

  if (pkCols.length > 0 && attrCols.length > 0) {
    skeletons.push({
      type: 'line',
      id: pkDividerId,
      x: pos.x,
      y: pos.y + HEADER_HEIGHT + pkSectionHeight,
      width,
      height: 0,
      points: [
        [0, 0],
        [width, 0],
      ],
      strokeColor: style.border,
      strokeWidth: 1,
      roughness: 0,
      roundness: null,
      groupIds: [groupId],
    });
  }

  if (pkCols.length > 0) {
    const pkTextY = pos.y + HEADER_HEIGHT + PK_PAD_Y;
    skeletons.push(
      {
        type: 'text',
        id: pkKeysId,
        x: pos.x + keyColWidth / 2,
        y: pkTextY,
        text: pkCols.map((c) => c.key ?? '').join('\n'),
        fontSize: BODY_FONT_SIZE,
        fontFamily: ERD_FONT_FAMILY,
        lineHeight: ROW_LINE_HEIGHT,
        strokeColor: '#0f172a',
        textAlign: 'center',
        verticalAlign: 'top',
        groupIds: [groupId],
      },
      {
        type: 'text',
        id: pkFieldsId,
        x: pos.x + keyColWidth + FIELD_PAD_X,
        y: pkTextY,
        text: pkCols.map(formatErdFieldLine).join('\n'),
        fontSize: BODY_FONT_SIZE,
        fontFamily: ERD_FONT_FAMILY,
        lineHeight: ROW_LINE_HEIGHT,
        strokeColor: '#0f172a',
        textAlign: 'left',
        verticalAlign: 'top',
        groupIds: [groupId],
      },
    );
  }

  if (attrCols.length > 0) {
    const attrTextY = pos.y + HEADER_HEIGHT + pkSectionHeight + ATTR_PAD_Y;
    const lastKeyIdx = attrCols.reduce((last, c, i) => (c.key ? i : last), -1);
    if (lastKeyIdx >= 0) {
      const attrKeyLines = attrCols.slice(0, lastKeyIdx + 1).map((c) => c.key || ' ');
      skeletons.push({
        type: 'text',
        id: attrKeysId,
        x: pos.x + keyColWidth / 2,
        y: attrTextY,
        text: attrKeyLines.join('\n'),
        fontSize: BODY_FONT_SIZE,
        fontFamily: ERD_FONT_FAMILY,
        lineHeight: ROW_LINE_HEIGHT,
        strokeColor: '#0f172a',
        textAlign: 'center',
        verticalAlign: 'top',
        groupIds: [groupId],
      });
    }
    skeletons.push({
      type: 'text',
      id: attrFieldsId,
      x: pos.x + keyColWidth + FIELD_PAD_X,
      y: attrTextY,
      text: attrCols.map(formatErdFieldLine).join('\n'),
      fontSize: BODY_FONT_SIZE,
      fontFamily: ERD_FONT_FAMILY,
      lineHeight: ROW_LINE_HEIGHT,
      strokeColor: '#1e293b',
      textAlign: 'left',
      verticalAlign: 'top',
      groupIds: [groupId],
    });
  }

  return { groupId, containerId, width, height, skeletons };
}

/** Strips visual table-role prefixes (e.g. `FACT · `, `DIM · `) from an ERD card header label. */
function normalizeErdHeaderName(rawText: string): string {
  const firstLine = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return '';
  return firstLine.replace(/^(?:FACT|DIM)\s*[·•:\-]\s*/i, '').trim();
}

/** Finds all active ERD table cards currently placed on the Excalidraw canvas. */
export function listCanvasErdTables(elements: readonly Record<string, unknown>[]): CanvasErdTable[] {
  const activeTextById = new Map<string, Record<string, unknown>>();
  const activeTextByGroup = new Map<string, Record<string, unknown>[]>();
  for (const el of elements) {
    if (!el || el.isDeleted || el.type !== 'text') continue;
    const id = typeof el.id === 'string' ? el.id : '';
    if (id) activeTextById.set(id, el);
    if (Array.isArray(el.groupIds)) {
      for (const gid of el.groupIds) {
        if (typeof gid !== 'string' || !gid) continue;
        const list = activeTextByGroup.get(gid);
        if (list) list.push(el);
        else activeTextByGroup.set(gid, [el]);
      }
    }
  }

  const tables: CanvasErdTable[] = [];
  for (const el of elements) {
    if (!el || el.isDeleted || el.type !== 'rectangle') continue;
    const custom = el.customData as { erdTable?: boolean; tableName?: string; tableKind?: ErdTableKind } | undefined;
    if (!custom?.erdTable || typeof custom.tableName !== 'string') continue;

    const cardId = String(el.id ?? '');
    const cardY = Number(el.y) || 0;
    let liveName = '';

    // 1. Direct title-element lookup for un-cloned ERD cards (`<base>-card` -> `<base>-title`)
    if (cardId.endsWith('-card')) {
      const titleEl = activeTextById.get(`${cardId.slice(0, -5)}-title`);
      if (titleEl && typeof titleEl.text === 'string') {
        liveName = normalizeErdHeaderName(titleEl.text);
      }
    }

    // 2. Fallback for duplicated/cloned ERD cards (regenerated IDs, shared groupId): pick the header text in the card's top band
    if (!liveName && Array.isArray(el.groupIds)) {
      let bestText: Record<string, unknown> | null = null;
      let bestY = Number.POSITIVE_INFINITY;
      for (const gid of el.groupIds) {
        if (typeof gid !== 'string') continue;
        for (const textEl of activeTextByGroup.get(gid) ?? []) {
          const ty = Number(textEl.y);
          if (!Number.isFinite(ty)) continue;
          if (ty >= cardY - 12 && ty <= cardY + HEADER_HEIGHT + 12 && ty < bestY) {
            bestY = ty;
            bestText = textEl;
          }
        }
      }
      if (bestText && typeof bestText.text === 'string') {
        liveName = normalizeErdHeaderName(bestText.text);
      }
    }

    tables.push({
      id: cardId,
      name: liveName || custom.tableName,
      kind: custom.tableKind ?? 'entity',
      x: Number(el.x) || 0,
      y: cardY,
      width: Number(el.width) || 240,
      height: Number(el.height) || 120,
    });
  }
  return tables;
}

export interface FullscreenEscapeContext {
  modalOpen: boolean;
  hasActiveCardinality: boolean;
  activeElementTag?: string | null;
  activeElementEditable?: boolean;
  appState?: {
    editingTextElement?: unknown;
    editingLinearElement?: unknown;
    newElement?: unknown;
    multiElement?: unknown;
    openMenu?: unknown;
    openPopup?: unknown;
    openDialog?: unknown;
    openSidebar?: unknown;
    activeTool?: { type?: string } | null;
    selectedElementIds?: Record<string, unknown> | null;
    selectedGroupIds?: Record<string, unknown> | null;
  } | null;
}

/**
 * Determines whether pressing Escape should exit fullscreen diagram mode rather than letting
 * Excalidraw handle Escape (e.g., finishing text edits, canceling a drawing tool, or deselecting).
 */
export function shouldEscapeExitDiagramFullscreen(ctx: FullscreenEscapeContext): boolean {
  if (ctx.modalOpen || ctx.hasActiveCardinality) return false;
  const tag = (ctx.activeElementTag ?? '').toUpperCase();
  if (ctx.activeElementEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return false;
  }
  const s = ctx.appState;
  if (!s) return true;
  if (
    s.editingTextElement ||
    s.editingLinearElement ||
    s.newElement ||
    s.multiElement ||
    s.openMenu ||
    s.openPopup ||
    s.openDialog ||
    s.openSidebar
  ) {
    return false;
  }
  const toolType = s.activeTool?.type;
  if (toolType && toolType !== 'selection' && toolType !== 'hand') {
    return false;
  }
  if (s.selectedElementIds && Object.values(s.selectedElementIds).some(Boolean)) {
    return false;
  }
  if (s.selectedGroupIds && Object.values(s.selectedGroupIds).some(Boolean)) {
    return false;
  }
  return true;
}

/** Builds a native Crow's Foot Excalidraw arrow connecting two ERD tables edge-to-edge. */
export function buildCrowFootArrowSkeleton(opts: {
  from: Pick<CanvasErdTable, 'id' | 'x' | 'y' | 'width' | 'height'>;
  to: Pick<CanvasErdTable, 'id' | 'x' | 'y' | 'width' | 'height'>;
  cardinality: CrowFootCardinality;
  label?: string;
  id?: string;
}): ExcalidrawElementSkeleton {
  const preset = CROWFOOT_PRESETS.find((p) => p.id === opts.cardinality) ?? CROWFOOT_PRESETS[1];
  const fromCx = opts.from.x + opts.from.width / 2;
  const fromCy = opts.from.y + opts.from.height / 2;
  const toCx = opts.to.x + opts.to.width / 2;
  const toCy = opts.to.y + opts.to.height / 2;
  const dx = toCx - fromCx;
  const dy = toCy - fromCy;

  let startX: number;
  let startY: number;
  let endX: number;
  let endY: number;

  if (Math.abs(dx) >= Math.abs(dy)) {
    // Horizontal connection (left <-> right edges)
    if (dx >= 0) {
      startX = opts.from.x + opts.from.width;
      endX = opts.to.x;
    } else {
      startX = opts.from.x;
      endX = opts.to.x + opts.to.width;
    }
    startY = fromCy;
    endY = toCy;
  } else {
    // Vertical connection (top <-> bottom edges)
    startX = fromCx;
    endX = toCx;
    if (dy >= 0) {
      startY = opts.from.y + opts.from.height;
      endY = opts.to.y;
    } else {
      startY = opts.from.y;
      endY = opts.to.y + opts.to.height;
    }
  }

  const labelText = (opts.label ?? '').trim();

  return {
    type: 'arrow',
    id: opts.id || makeId('erd-rel'),
    x: startX,
    y: startY,
    width: endX - startX,
    height: endY - startY,
    points: [
      [0, 0],
      [endX - startX, endY - startY],
    ],
    strokeColor: '#334155',
    strokeWidth: 2,
    roughness: 0,
    startArrowhead: preset.startArrowhead,
    endArrowhead: preset.endArrowhead,
    ...(labelText
      ? {
          label: {
            text: labelText,
            fontSize: 13,
            fontFamily: 2,
            strokeColor: '#1e293b',
          },
        }
      : {}),
  };
}

/**
 * Attaches an already-converted arrow element to two existing table cards on the scene
 * so dragging either table keeps the Crow's Foot connector bound to it.
 */
export function bindArrowToSceneTables<T extends Record<string, unknown>>(
  existingElements: readonly T[],
  newArrowElements: readonly T[],
  fromId: string,
  toId: string,
): T[] {
  const arrow = newArrowElements.find((el) => el.type === 'arrow');
  if (!arrow || !fromId || !toId) {
    return [...existingElements, ...newArrowElements];
  }
  const arrowId = String(arrow.id ?? '');
  const updatedExisting = existingElements.map((el) => {
    const id = String(el.id ?? '');
    if (id !== fromId && id !== toId) return el;
    const prevBound = Array.isArray(el.boundElements) ? (el.boundElements as Array<{ id: string; type: string }>) : [];
    if (prevBound.some((b) => b.id === arrowId)) return el;
    return {
      ...el,
      boundElements: [...prevBound, { id: arrowId, type: 'arrow' }],
    };
  });
  const updatedNew = newArrowElements.map((el) => {
    if (el !== arrow) return el;
    return {
      ...el,
      startBinding: { elementId: fromId, focus: 0, gap: 4 },
      endBinding: { elementId: toId, focus: 0, gap: 4 },
    };
  });
  return [...updatedExisting, ...updatedNew];
}

/** Prebuilt ERD & Star Schema skeletons used to seed Excalidraw's built-in Library panel. */
export function buildDefaultErdLibrarySkeletons(): Array<{
  id: string;
  name: string;
  skeletons: ExcalidrawElementSkeleton[];
}> {
  const sampleFrom = { id: '', x: 0, y: 0, width: 10, height: 10 };
  const sampleTo = { id: '', x: 200, y: 0, width: 10, height: 10 };
  return [
    {
      id: 'erd-lib-entity',
      name: 'ERD Entity Table',
      skeletons: buildErdTableSkeletons(
        {
          name: 'entity_table',
          kind: 'entity',
          columns: [
            { key: 'PK', name: 'id', type: 'BIGINT' },
            { key: 'FK', name: 'user_id', type: 'VARCHAR' },
            { key: '', name: 'name', type: 'VARCHAR' },
            { key: '', name: 'created_at', type: 'TIMESTAMP' },
          ],
        },
        { x: 0, y: 0 },
        'lib-entity',
      ).skeletons,
    },
    {
      id: 'erd-lib-fact',
      name: 'Star Schema Fact Table',
      skeletons: buildErdTableSkeletons(
        { name: 'fact_daily_activity', kind: 'fact', columns: defaultColumnsForKind('fact') },
        { x: 0, y: 0 },
        'lib-fact',
      ).skeletons,
    },
    {
      id: 'erd-lib-dim',
      name: 'Star Schema Dimension Table',
      skeletons: buildErdTableSkeletons(
        { name: 'dim_user', kind: 'dimension', columns: defaultColumnsForKind('dimension') },
        { x: 0, y: 0 },
        'lib-dim',
      ).skeletons,
    },
    {
      id: 'erd-lib-1n',
      name: "1:N Crow's Foot",
      skeletons: [
        buildCrowFootArrowSkeleton({ from: sampleFrom, to: sampleTo, cardinality: 'one_to_many', label: '1:N', id: 'lib-rel-1n' }),
      ],
    },
    {
      id: 'erd-lib-11',
      name: "1:1 Crow's Foot",
      skeletons: [
        buildCrowFootArrowSkeleton({ from: sampleFrom, to: sampleTo, cardinality: 'one_to_one', label: '1:1', id: 'lib-rel-11' }),
      ],
    },
    {
      id: 'erd-lib-mn',
      name: "M:N Crow's Foot",
      skeletons: [
        buildCrowFootArrowSkeleton({ from: sampleFrom, to: sampleTo, cardinality: 'many_to_many', label: 'M:N', id: 'lib-rel-mn' }),
      ],
    },
  ];
}
