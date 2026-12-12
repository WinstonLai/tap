import { describe, expect, it } from 'vitest';
import {
  bindArrowToSceneTables,
  buildCrowFootArrowSkeleton,
  buildDefaultErdLibrarySkeletons,
  buildErdTableSkeletons,
  CROWFOOT_PRESETS,
  findNextTablePosition,
  formatErdColumnLine,
  listCanvasErdTables,
  parseColumnsText,
} from './erdShapes';
import { extractDiagramText } from './marking';

describe('ERD table & Crow’s Foot diagram builders', () => {
  it('builds grouped ERD table skeletons whose labels are readable by auto-marking', () => {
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

    expect(built.skeletons).toHaveLength(4);
    expect(built.skeletons.every((s) => Array.isArray(s.groupIds) && s.groupIds.includes('t1-grp'))).toBe(true);

    const tables = listCanvasErdTables(built.skeletons as unknown as Record<string, unknown>[]);
    expect(tables).toHaveLength(1);
    expect(tables[0]).toMatchObject({ id: 't1-card', name: 'fact_daily_activity', kind: 'fact', x: 100, y: 120 });

    // Confirm keyword rubric marking extracts the table title, PK/FK tags, and columns
    const extracted = extractDiagramText({ elements: built.skeletons as unknown as Record<string, unknown>[] });
    expect(extracted).toContain('FACT · fact_daily_activity');
    expect(extracted).toContain('[PK]');
    expect(extracted).toContain('user_sk : INT');
    expect(extracted).toContain('mvpa_mins : INT');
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
      step_count INT
    `);
    expect(parsed).toEqual([
      { key: 'PK', name: 'user_id', type: 'VARCHAR' },
      { key: 'PK, FK', name: 'activity_date', type: 'DATE' },
      { key: 'FK', name: 'device_id', type: 'VARCHAR(64)' },
      { key: '', name: 'step_count', type: 'INT' },
    ]);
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
  });
});
