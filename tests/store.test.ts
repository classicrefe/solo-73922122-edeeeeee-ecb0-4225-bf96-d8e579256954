import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initialState, loadDraft, moveLanding, setLanding, switchSlot } from '../src/store';
import type { RawDraft } from '../src/types';

const here = dirname(fileURLToPath(import.meta.url));
const src = (name: string): string => readFileSync(join(here, '..', 'samples', name), 'utf8');

describe('载入 / 替换 / 换稿续读', () => {
  it('首次载入：落点取首格并生成朗读', () => {
    let s = initialState();
    s = loadDraft(s, 'A', src('draft-a.json'));
    expect(s.active).toBe('A');
    expect(s.landing).toEqual({ rowId: 'r1', colId: 'Q1' });
    expect(s.announcement).toContain('食品类');
    expect(s.slots.A.error).toBeNull();
  });

  it('替换当前稿：按行列编号在新稿续读，表头与值按新稿朗读', () => {
    let s = initialState();
    s = loadDraft(s, 'A', src('draft-a.json'));
    s = moveLanding(s, 'right');
    s = moveLanding(s, 'down');
    expect(s.landing).toEqual({ rowId: 'r2', colId: 'Q2' });
    s = loadDraft(s, 'A', src('draft-b.json'));
    expect(s.slots.A.error).toBeNull();
    expect(s.landing).toEqual({ rowId: 'r2', colId: 'Q2' });
    expect(s.announcement).toBe('食品类，饮料，东区，二季度，22');
    expect(s.notice).toContain('续读');
  });

  it('切到 B 稿：同一编号落点继续读', () => {
    let s = initialState();
    s = loadDraft(s, 'A', src('draft-a.json'));
    s = loadDraft(s, 'B', src('draft-b.json'));
    s = moveLanding(s, 'down');
    expect(s.landing).toEqual({ rowId: 'r2', colId: 'Q1' });
    s = switchSlot(s, 'B');
    expect(s.active).toBe('B');
    expect(s.landing).toEqual({ rowId: 'r2', colId: 'Q1' });
    expect(s.announcement).toContain('20');
  });

  it('新稿缺列编号：拒绝替换，留在原稿原落点', () => {
    const mk = (colIds: string[]): string =>
      JSON.stringify({
        name: 'mini',
        rowCount: 1,
        colCount: 2,
        rowIds: ['r1'],
        colIds,
        columnHeaders: [
          { text: '外', layer: 0, start: 0, span: 2 },
          { text: '内1', layer: 1, start: 0 },
          { text: '内2', layer: 1, start: 1 },
        ],
        rowHeaders: [
          { text: '行外', layer: 0, start: 0 },
          { text: '行内', layer: 1, start: 0 },
        ],
        cells: [
          { rowId: 'r1', colId: colIds[0], value: 'a' },
          { rowId: 'r1', colId: colIds[1], value: 'b' },
        ],
      });

    let s = initialState();
    s = loadDraft(s, 'A', mk(['c1', 'c2']));
    expect(s.landing).toEqual({ rowId: 'r1', colId: 'c1' });
    const beforeName = s.slots.A.layout!.name;
    // 结构完整可通过校验，但缺当前落点的列编号 c1
    s = loadDraft(s, 'A', mk(['cx', 'c2']));
    expect(s.slots.A.layout!.name).toBe(beforeName);
    expect(s.landing).toEqual({ rowId: 'r1', colId: 'c1' });
    expect(s.notice).toContain('替换被拒绝');
    expect(s.notice).toContain('c1');
  });

  it('切换目标稿缺行编号：拒绝切换并说明原因', () => {
    let s = initialState();
    s = loadDraft(s, 'A', src('draft-a.json'));
    const mutated = JSON.parse(src('draft-b.json')) as RawDraft;
    mutated.rowIds = ['r3', 'rX', 'r4', 'r2'];
    mutated.cells = (mutated.cells ?? []).map((c) => (c.rowId === 'r1' ? { ...c, rowId: 'rX' } : c));
    s = loadDraft(s, 'B', JSON.stringify(mutated));
    expect(s.slots.B.error).toBeNull(); // 非活动槽：结构本身合法，先存放
    s = switchSlot(s, 'B');
    expect(s.active).toBe('A');
    expect(s.notice).toContain('切换被拒绝');
    expect(s.notice).toContain('r1');
  });

  it('坏稿（空洞/重叠/JSON 语法）不会覆盖当前稿', () => {
    let s = initialState();
    s = loadDraft(s, 'A', src('draft-a.json'));
    const goodName = s.slots.A.layout!.name;
    s = loadDraft(s, 'A', src('invalid-hole.json'));
    expect(s.slots.A.layout!.name).toBe(goodName);
    expect(s.slots.A.error).toContain('空洞');
    s = loadDraft(s, 'A', src('invalid-overlap.json'));
    expect(s.slots.A.layout!.name).toBe(goodName);
    expect(s.slots.A.error).toContain('重叠');
    s = loadDraft(s, 'A', '{ not json');
    expect(s.slots.A.layout!.name).toBe(goodName);
    expect(s.slots.A.error).toContain('JSON 解析失败');
  });

  it('点击 setLanding 后落点为合并前锚定单格并重新朗读', () => {
    let s = initialState();
    s = loadDraft(s, 'A', src('draft-a.json'));
    s = setLanding(s, { rowId: 'r3', colId: 'Q2' });
    expect(s.landing).toEqual({ rowId: 'r3', colId: 'Q2' });
    expect(s.announcement).toContain('半年合并-东');
  });
});
