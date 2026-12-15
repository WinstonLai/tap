import { describe, expect, it } from 'vitest';
import {
  bindArrowToSceneTables,
  buildCrowFootArrowSkeleton,
  buildDefaultErdLibrarySkeletons,
  buildErdTableSkeletons,
  CROWFOOT_PRESETS,
  ERD_TABLE_STYLES,
  findNextTablePosition,
  formatErdColumnLine,
  formatErdFieldLine,
  listCanvasErdTables,
  parseColumnsText,
  shouldEscapeExitDiagramFullscreen,
} from './erdShapes';
import { extractDiagramText } from './marking';

describe('ERD table & Crow’s Foot diagram builders', () => {
  it('builds sharp-cornered two-column ERD table skeletons readable by auto-marking', () => {
    const built = buildErdTableSkeletons(
      {
        name: 'fact_daily_activity',
        kind: 'fact',
        columns: [
          { key: 'PK', name: 'activity_fact_id', type: 'BIGINT' },
          { key: 'FK', name: 'user_sk', type: 'INT' },
          { key: '', name: 'mvpa_mins', type: 'INT' },
        ],
      },
      { x: 100, y: 120 },
      't1',
    );

    // card + header + title + vertical col divider + horizontal PK divider + pk keys + pk fields + attr keys + attr fields
    expect(built.skeletons).toHaveLength(9);
    expect(built.skeletons.every((s) => Array.isArray(s.groupIds) && s.groupIds.includes('t1-grp'))).toBe(true);

    const byId = new Map(built.skeletons.map((s) => [s.id, s as Record<string, unknown>]));

    // Outer container & header are perfect rectangles with no rounded corners and solid header fill
    const card = byId.get('t1-card')!;
    const header = byId.get('t1-hdr')!;
    const title = byId.get('t1-title')!;
    expect(card).toMatchObject({ type: 'rectangle', roundness: null, roughness: 0, fillStyle: 'solid' });
    expect(header).toMatchObject({
      type: 'rectangle',
      roundness: null,
      roughness: 0,
      fillStyle: 'solid',
      backgroundColor: ERD_TABLE_STYLES.fact.headerBg,
    });
    expect(title).toMatchObject({
      type: 'text',
      text: 'FACT · fact_daily_activity',
      strokeColor: '#ffffff',
      textAlign: 'center',
      verticalAlign: 'middle',
    });

    // Standalone PK/FK column divider & horizontal PK separator line
    const colDivider = byId.get('t1-col-div')!;
    const pkDivider = byId.get('t1-pk-div')!;
    expect(colDivider).toMatchObject({ type: 'line', width: 0, roundness: null, roughness: 0 });
    expect(pkDivider).toMatchObject({ type: 'line', width: built.width, height: 0, roundness: null, roughness: 0 });
    expect(Number(colDivider.x)).toBeGreaterThan(100);
    expect(Number(colDivider.x)).toBeLessThan(100 + built.width);

    // Keys and field names are placed in separate aligned columns
    const pkKeys = byId.get('t1-pk-keys')!;
    const pkFields = byId.get('t1-pk-fields')!;
    const attrKeys = byId.get('t1-attr-keys')!;
    const attrFields = byId.get('t1-attr-fields')!;
    expect(pkKeys).toMatchObject({ text: 'PK', textAlign: 'center', y: pkFields.y, lineHeight: pkFields.lineHeight });
    expect(pkFields).toMatchObject({ text: 'activity_fact_id : BIGINT', textAlign: 'left' });
    expect(Number(pkKeys.x)).toBeLessThan(Number(colDivider.x));
    expect(Number(pkFields.x)).toBeGreaterThan(Number(colDivider.x));
    expect(attrKeys).toMatchObject({ text: 'FK', textAlign: 'center', y: attrFields.y, lineHeight: attrFields.lineHeight });
    expect(attrFields).toMatchObject({ text: 'user_sk : INT\nmvpa_mins : INT', textAlign: 'left' });
    expect(Number(attrKeys.x)).toBeLessThan(Number(colDivider.x));
    expect(Number(attrFields.x)).toBeGreaterThan(Number(colDivider.x));

    const tables = listCanvasErdTables(built.skeletons as unknown as Record<string, unknown>[]);
    expect(tables).toHaveLength(1);
    expect(tables[0]).toMatchObject({ id: 't1-card', name: 'fact_daily_activity', kind: 'fact', x: 100, y: 120 });

    // Confirm keyword rubric marking extracts the table title, PK/FK tags, and columns
    const extracted = extractDiagramText({ elements: built.skeletons as unknown as Record<string, unknown>[] });
    expect(extracted).toContain('FACT · fact_daily_activity');
    expect(extracted).toMatch(/\bPK\b/);
    expect(extracted).toMatch(/\bFK\b/);
    expect(extracted).toContain('user_sk : INT');
    expect(extracted).toContain('mvpa_mins : INT');
  });

  it('handles tables without FKs, mid-list FKs, composite PK/FK keys, and PK-only tables', () => {
    // No FKs: vertical divider remains, no empty attr-keys element emitted
    const noFk = buildErdTableSkeletons(
      {
        name: 'Coverage',
        kind: 'entity',
        columns: [
          { key: 'PK', name: 'ID' },
          { key: '', name: 'CoverageName' },
          { key: '', name: 'Code' },
        ],
      },
      { x: 0, y: 0 },
      'cov',
    );
    const covIds = noFk.skeletons.map((s) => s.id);
    expect(covIds).toContain('cov-col-div');
    expect(covIds).toContain('cov-pk-div');
    expect(covIds).not.toContain('cov-attr-keys');
    const covFields = noFk.skeletons.find((s) => s.id === 'cov-attr-fields') as Record<string, unknown>;
    expect(covFields.text).toBe('CoverageName\nCode');

    // Non-key attribute before FK preserves vertical row alignment
    const midFk = buildErdTableSkeletons(
      {
        name: 'Policy',
        kind: 'entity',
        columns: [
          { key: 'PK', name: 'id' },
          { key: '', name: 'status' },
          { key: 'FK', name: 'customer_id' },
          { key: '', name: 'created_at' },
        ],
      },
      { x: 0, y: 0 },
      'pol',
    );
    const midAttrKeys = midFk.skeletons.find((s) => s.id === 'pol-attr-keys') as Record<string, unknown>;
    expect(midAttrKeys.text).toBe(' \nFK');

    // Composite PK, FK widens the standalone key column and omits PK divider when no non-PK rows exist
    const composite = buildErdTableSkeletons(
      {
        name: 'Policy_Coverage',
        kind: 'entity',
        columns: [
          { key: 'PK, FK', name: 'Policy_ID' },
          { key: 'PK, FK', name: 'Coverage_ID' },
        ],
      },
      { x: 0, y: 0 },
      'comp',
    );
    const compColDiv = composite.skeletons.find((s) => s.id === 'comp-col-div') as Record<string, unknown>;
    expect(compColDiv.x).toBe(64);
    expect(composite.skeletons.some((s) => s.id === 'comp-pk-div')).toBe(false);
  });

  it('auto-places new tables in non-overlapping grid slots', () => {
    const firstPos = findNextTablePosition([]);
    const t1 = buildErdTableSkeletons(
      { name: 'users', kind: 'entity', columns: [{ key: 'PK', name: 'user_id', type: 'VARCHAR' }] },
      firstPos,
      't1',
    );
    const secondPos = findNextTablePosition(t1.skeletons as unknown as Record<string, unknown>[]);
    expect(secondPos.x).toBeGreaterThan(firstPos.x + t1.width);
  });

  it('parses quick-paste column definitions cleanly', () => {
    const parsed = parseColumnsText(`
      PK user_id VARCHAR
      PK, FK activity_date : DATE
      [FK] device_id VARCHAR(64)
      FK1 policy_id BIGINT
      step_count INT
    `);
    expect(parsed).toEqual([
      { key: 'PK', name: 'user_id', type: 'VARCHAR' },
      { key: 'PK, FK', name: 'activity_date', type: 'DATE' },
      { key: 'FK', name: 'device_id', type: 'VARCHAR(64)' },
      { key: 'FK', name: 'policy_id', type: 'BIGINT' },
      { key: '', name: 'step_count', type: 'INT' },
    ]);
    expect(formatErdFieldLine(parsed[0])).toBe('user_id : VARCHAR');
    expect(formatErdFieldLine({ key: 'PK', name: 'ID' })).toBe('ID');
    expect(formatErdColumnLine(parsed[0])).toBe('[PK]    user_id : VARCHAR');
  });

  it('builds native Crow’s Foot connectors and binds them to existing table cards', () => {
    const from = { id: 'card-a', x: 80, y: 80, width: 260, height: 160 };
    const to = { id: 'card-b', x: 460, y: 80, width: 260, height: 160 };

    const rel = buildCrowFootArrowSkeleton({
      from,
      to,
      cardinality: 'one_to_many',
      label: '1:N (user_id)',
      id: 'rel-1',
    });

    expect(rel.type).toBe('arrow');
    expect(rel.startArrowhead).toBe('crowfoot_one');
    expect(rel.endArrowhead).toBe('crowfoot_one_or_many');
    expect(rel.x).toBe(340); // right edge of from
    expect(rel.y).toBe(160); // vertical midpoint of from
    expect(rel.width).toBe(120); // gap to left edge of to

    // Verify all 4 cardinality presets use valid Excalidraw crowfoot arrowheads
    expect(CROWFOOT_PRESETS.map((p) => [p.startArrowhead, p.endArrowhead])).toEqual([
      ['crowfoot_one', 'crowfoot_one'],
      ['crowfoot_one', 'crowfoot_one_or_many'],
      ['crowfoot_one', 'crowfoot_many'],
      ['crowfoot_many', 'crowfoot_many'],
    ]);

    const existing = [
      { id: 'card-a', type: 'rectangle', boundElements: [] },
      { id: 'card-b', type: 'rectangle', boundElements: [] },
    ];
    const bound = bindArrowToSceneTables(existing, [rel as unknown as Record<string, unknown>], 'card-a', 'card-b');
    const cardA = bound.find((e) => e.id === 'card-a')!;
    const cardB = bound.find((e) => e.id === 'card-b')!;
    const arrow = bound.find((e) => e.id === 'rel-1')!;
    expect(cardA.boundElements).toEqual([{ id: 'rel-1', type: 'arrow' }]);
    expect(cardB.boundElements).toEqual([{ id: 'rel-1', type: 'arrow' }]);
    expect(arrow.startBinding).toEqual({ elementId: 'card-a', focus: 0, gap: 4 });
    expect(arrow.endBinding).toEqual({ elementId: 'card-b', focus: 0, gap: 4 });
  });

  it('seeds reusable ERD & Crow’s Foot templates for the Excalidraw Library', () => {
    const lib = buildDefaultErdLibrarySkeletons();
    expect(lib.map((i) => i.id)).toEqual([
      'erd-lib-entity',
      'erd-lib-fact',
      'erd-lib-dim',
      'erd-lib-1n',
      'erd-lib-11',
      'erd-lib-mn',
    ]);
    expect(lib.every((i) => i.skeletons.length > 0)).toBe(true);

    // Every library table template uses sharp rectangles (roundness: null) and a standalone key column
    for (const tableId of ['erd-lib-entity', 'erd-lib-fact', 'erd-lib-dim']) {
      const item = lib.find((i) => i.id === tableId)!;
      const rects = item.skeletons.filter((s) => s.type === 'rectangle') as Array<Record<string, unknown>>;
      expect(rects.length).toBe(2);
      expect(rects.every((r) => r.roundness === null && r.roughness === 0)).toBe(true);
      expect(item.skeletons.some((s) => s.type === 'line' && s.id?.endsWith('-col-div'))).toBe(true);
    }
  });

  it('reflects canvas-renamed ERD table headers (including cloned tables) in listCanvasErdTables', () => {
    const built = buildErdTableSkeletons(
      {
        name: 'fact_daily_activity',
        kind: 'fact',
        columns: [{ key: 'PK', name: 'id', type: 'BIGINT' }],
      },
      { x: 100, y: 120 },
      'orig',
    );
    const elements = built.skeletons.map((s) => ({ ...s })) as Array<Record<string, unknown>>;

    // Rename original table header directly on canvas
    const titleEl = elements.find((el) => el.id === 'orig-title')!;
    titleEl.text = 'FACT · fact_mvpa_sessions';
    expect(listCanvasErdTables(elements)[0].name).toBe('fact_mvpa_sessions');

    // Simulate a duplicated table (regenerated IDs, shared cloned groupId) renamed on canvas
    const clonedCard: Record<string, unknown> = {
      ...(elements.find((el) => el.id === 'orig-card')!),
      id: 'cloned-rect-99',
      x: 500,
      y: 120,
      groupIds: ['cloned-grp-99'],
    };
    const clonedTitle: Record<string, unknown> = {
      ...(elements.find((el) => el.id === 'orig-title')!),
      id: 'cloned-text-99',
      x: 620,
      y: 138,
      text: 'DIM · dim_participant',
      groupIds: ['cloned-grp-99'],
    };
    const tables = listCanvasErdTables([...elements, clonedCard, clonedTitle]);
    expect(tables.map((t) => t.name)).toEqual(['fact_mvpa_sessions', 'dim_participant']);
  });

  it('only exits diagram fullscreen on Escape when Excalidraw is idle', () => {
    expect(
      shouldEscapeExitDiagramFullscreen({
        modalOpen: false,
        hasActiveCardinality: false,
        activeElementTag: 'DIV',
        appState: { activeTool: { type: 'selection' }, selectedElementIds: {} },
      }),
    ).toBe(true);

    // Must NOT exit fullscreen while editing text, drawing arrows, selecting elements, or using modals
    expect(
      shouldEscapeExitDiagramFullscreen({
        modalOpen: false,
        hasActiveCardinality: false,
        activeElementTag: 'TEXTAREA',
        appState: { activeTool: { type: 'selection' } },
      }),
    ).toBe(false);
    expect(
      shouldEscapeExitDiagramFullscreen({
        modalOpen: false,
        hasActiveCardinality: true,
        appState: { activeTool: { type: 'arrow' } },
      }),
    ).toBe(false);
    expect(
      shouldEscapeExitDiagramFullscreen({
        modalOpen: false,
        hasActiveCardinality: false,
        appState: { activeTool: { type: 'selection' }, selectedElementIds: { 't1-card': true } },
      }),
    ).toBe(false);
    expect(
      shouldEscapeExitDiagramFullscreen({
        modalOpen: false,
        hasActiveCardinality: false,
        appState: { activeTool: { type: 'selection' }, editingTextElement: { id: 'txt1' } },
      }),
    ).toBe(false);
    expect(
      shouldEscapeExitDiagramFullscreen({
        modalOpen: true,
        hasActiveCardinality: false,
        appState: { activeTool: { type: 'selection' } },
      }),
    ).toBe(false);
  });
});
