import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { firstLanding, move, readAt } from '../src/navigate';
import { parseDraft } from '../src/parse';
import type { Layout, RawDraft } from '../src/types';

const here = dirname(fileURLToPath(import.meta.url));
const layoutOf = (name: string): Layout => {
  const raw = JSON.parse(readFileSync(join(here, '..', 'samples', name), 'utf8')) as RawDraft;
  const r = parseDraft(raw);
  if (!r.ok) throw new Error(r.errors.join('；'));
  return r.layout;
};

describe('方向键：沿落点行列跳出当前合并矩形', () => {
  const layout = layoutOf('draft-a.json');

  it('初始落点为左上角单格', () => {
    expect(firstLanding(layout)).toEqual({ rowId: 'r1', colId: 'Q1' });
  });

  it('普通格之间逐格移动', () => {
    expect(move(layout, { rowId: 'r1', colId: 'Q1' }, 'right')).toEqual({ rowId: 'r1', colId: 'Q2' });
    expect(move(layout, { rowId: 'r1', colId: 'Q2' }, 'left')).toEqual({ rowId: 'r1', colId: 'Q1' });
    expect(move(layout, { rowId: 'r1', colId: 'Q1' }, 'down')).toEqual({ rowId: 'r2', colId: 'Q1' });
    expect(move(layout, { rowId: 'r2', colId: 'Q1' }, 'up')).toEqual({ rowId: 'r1', colId: 'Q1' });
  });

  it('横向：从合并格成员落点一次跳到格外侧第一格', () => {
    // r3 行：Q1-Q2 合并、Q3-Q4 合并
    expect(move(layout, { rowId: 'r3', colId: 'Q1' }, 'right')).toEqual({ rowId: 'r3', colId: 'Q3' });
    expect(move(layout, { rowId: 'r3', colId: 'Q2' }, 'right')).toEqual({ rowId: 'r3', colId: 'Q3' });
    // 向左：Q3/Q4 先落 Q2（左邻矩形的右成员）；Q2 与 Q1 同属一个矩形，再按不动
    expect(move(layout, { rowId: 'r3', colId: 'Q3' }, 'left')).toEqual({ rowId: 'r3', colId: 'Q2' });
    expect(move(layout, { rowId: 'r3', colId: 'Q4' }, 'left')).toEqual({ rowId: 'r3', colId: 'Q2' });
    expect(move(layout, { rowId: 'r3', colId: 'Q2' }, 'left')).toEqual({ rowId: 'r3', colId: 'Q2' });
  });

  it('纵向：保持列编号，跳到下方第一格', () => {
    // r4 的 Q2-Q3 是横向合并，纵向移动按列走
    expect(move(layout, { rowId: 'r3', colId: 'Q2' }, 'down')).toEqual({ rowId: 'r4', colId: 'Q2' });
    expect(move(layout, { rowId: 'r4', colId: 'Q2' }, 'up')).toEqual({ rowId: 'r3', colId: 'Q2' });
  });

  it('边界外无格时落点不变', () => {
    const edge = { rowId: 'r1', colId: 'Q1' };
    expect(move(layout, edge, 'up')).toEqual(edge);
    expect(move(layout, edge, 'left')).toEqual(edge);
    expect(move(layout, { rowId: 'r4', colId: 'Q4' }, 'down')).toEqual({ rowId: 'r4', colId: 'Q4' });
    expect(move(layout, { rowId: 'r3', colId: 'Q4' }, 'right')).toEqual({ rowId: 'r3', colId: 'Q4' });
  });

  it('纵向合并格（height>1）同样一次跳出', () => {
    const raw: RawDraft = {
      name: 'vmerge',
      rowCount: 3,
      colCount: 1,
      rowIds: ['a', 'b', 'c'],
      colIds: ['x'],
      columnHeaders: [
        { text: '外', layer: 0, start: 0 },
        { text: '内', layer: 1, start: 0 },
      ],
      rowHeaders: [
        { text: '外', layer: 0, start: 0, span: 3 },
        { text: '甲', layer: 1, start: 0 },
        { text: '乙', layer: 1, start: 1 },
        { text: '丙', layer: 1, start: 2 },
      ],
      cells: [
        { rowId: 'a', colId: 'x', value: '纵并', height: 2 },
        { rowId: 'c', colId: 'x', value: '尾' },
      ],
    };
    const r = parseDraft(raw);
    if (!r.ok) throw new Error(r.errors.join('；'));
    const l = r.layout;
    expect(move(l, { rowId: 'a', colId: 'x' }, 'down')).toEqual({ rowId: 'c', colId: 'x' });
    expect(move(l, { rowId: 'b', colId: 'x' }, 'down')).toEqual({ rowId: 'c', colId: 'x' });
    // 向上先落到合并矩形外侧第一格（成员单格 b），再向上仍在同一矩形内故不动
    expect(move(l, { rowId: 'c', colId: 'x' }, 'up')).toEqual({ rowId: 'b', colId: 'x' });
    expect(move(l, { rowId: 'b', colId: 'x' }, 'up')).toEqual({ rowId: 'b', colId: 'x' });
  });
});

describe('读屏文案：先行头后列头，外→内，同一只读一次', () => {
  const layout = layoutOf('draft-a.json');

  it('普通落点朗读顺序与内容', () => {
    const r = readAt(layout, { rowId: 'r1', colId: 'Q1' });
    expect(r).not.toBeNull();
    expect(r!.rowHeaderPath.map((c) => c.text)).toEqual(['食品类', '坚果']);
    expect(r!.colHeaderPath.map((c) => c.text)).toEqual(['东区', '一季度']);
    expect(r!.announcement).toBe('食品类，坚果，东区，一季度，10');
  });

  it('合并格内任意成员落点读出同一个格值，但表头按落点各自的列读', () => {
    const a = readAt(layout, { rowId: 'r3', colId: 'Q1' })!;
    const b = readAt(layout, { rowId: 'r3', colId: 'Q2' })!;
    expect(a.value).toBe('半年合并-东');
    expect(b.value).toBe('半年合并-东');
    expect(a.colHeaderPath.map((c) => c.text)).toEqual(['东区', '一季度']);
    expect(b.colHeaderPath.map((c) => c.text)).toEqual(['东区', '二季度']);
    expect(a.announcement).not.toBe(b.announcement);
    expect(a.announcement).toBe('日用类，纸巾，东区，一季度，半年合并-东');
  });

  it('空值朗读为（空）', () => {
    const raw: RawDraft = {
      name: 'empty',
      rowCount: 1,
      colCount: 1,
      rowIds: ['r'],
      colIds: ['c'],
      columnHeaders: [
        { text: '外', layer: 0, start: 0 },
        { text: '内', layer: 1, start: 0 },
      ],
      rowHeaders: [
        { text: '行外', layer: 0, start: 0 },
        { text: '行内', layer: 1, start: 0 },
      ],
      cells: [{ rowId: 'r', colId: 'c', value: null }],
    };
    const r = parseDraft(raw);
    if (!r.ok) throw new Error(r.errors.join('；'));
    expect(readAt(r.layout, { rowId: 'r', colId: 'c' })!.announcement).toBe(
      '行外，行内，外，内，（空）',
    );
  });

  it('跨层合并表头只朗读一次', () => {
    const raw: RawDraft = {
      name: 'span2',
      rowCount: 1,
      colCount: 2,
      rowIds: ['r'],
      colIds: ['c1', 'c2'],
      columnHeaders: [
        { id: 'big', text: '纵贯列头', layer: 0, start: 0, span: 1, layerSpan: 2 },
        { text: '外2', layer: 0, start: 1 },
        { text: '内2', layer: 1, start: 1 },
      ],
      rowHeaders: [
        { text: '行外', layer: 0, start: 0 },
        { text: '行内', layer: 1, start: 0 },
      ],
      cells: [
        { rowId: 'r', colId: 'c1', value: 'v1' },
        { rowId: 'r', colId: 'c2', value: 'v2' },
      ],
    };
    const r = parseDraft(raw);
    if (!r.ok) throw new Error(r.errors.join('；'));
    const reading = readAt(r.layout, { rowId: 'r', colId: 'c1' })!;
    expect(reading.colHeaderPath.map((c) => c.id)).toEqual(['big']);
    expect(reading.announcement).toBe('行外，行内，纵贯列头，v1');
  });

  it('同一稳定落点在 B 稿读出不同表头与值（行列重排）', () => {
    const b = layoutOf('draft-b.json');
    const rb = readAt(b, { rowId: 'r1', colId: 'Q1' })!;
    // B 稿列顺序 Q3,Q1,Q4,Q2；r1 行顺序中 r1 在第 2 行，行头改为“坚果（修订）”
    expect(rb.colHeaderPath.map((c) => c.text)).toEqual(['东区', '一季度']);
    expect(rb.rowHeaderPath.map((c) => c.text)).toEqual(['食品类', '坚果（修订）']);
    expect(rb.value).toBe('10');
    const rb2 = readAt(b, { rowId: 'r4', colId: 'Q2' })!;
    expect(rb2.value).toBe('42（原合并已拆开）'); // A 稿同编号落点读的是“跨季合并”
    const rb3 = readAt(b, { rowId: 'r4', colId: 'Q3' })!;
    expect(rb3.value).toBe('43'); // A 稿同编号落点属于“跨季合并”矩形
  });
});
