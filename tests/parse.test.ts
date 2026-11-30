import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseDraft } from '../src/parse';
import type { RawDraft } from '../src/types';

const here = dirname(fileURLToPath(import.meta.url));
const load = (name: string): RawDraft =>
  JSON.parse(readFileSync(join(here, '..', 'samples', name), 'utf8')) as RawDraft;

function draft(overrides: Partial<RawDraft> = {}): RawDraft {
  return {
    name: 't',
    rowCount: 2,
    colCount: 2,
    rowIds: ['r1', 'r2'],
    colIds: ['c1', 'c2'],
    columnHeaders: [
      { id: 'h0', text: '外', layer: 0, start: 0, span: 2 },
      { id: 'h1', text: '内1', layer: 1, start: 0 },
      { id: 'h2', text: '内2', layer: 1, start: 1 },
    ],
    rowHeaders: [
      { id: 'r0', text: '行外', layer: 0, start: 0, span: 2 },
      { id: 'r1h', text: '行内1', layer: 1, start: 0 },
      { id: 'r2h', text: '行内2', layer: 1, start: 1 },
    ],
    cells: [
      { rowId: 'r1', colId: 'c1', value: 'a' },
      { rowId: 'r1', colId: 'c2', value: 'b' },
      { rowId: 'r2', colId: 'c1', value: 'c' },
      { rowId: 'r2', colId: 'c2', value: 'd' },
    ],
    ...overrides,
  };
}

describe('parseDraft 校验', () => {
  it('两份示例稿均合法', () => {
    expect(parseDraft(load('draft-a.json')).ok).toBe(true);
    expect(parseDraft(load('draft-b.json')).ok).toBe(true);
  });

  it('数据区空洞必须报错并指出位置', () => {
    const r = parseDraft(load('invalid-hole.json'));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.join(' ')).toContain('数据区存在空洞');
      expect(r.errors.join(' ')).toContain('行 1');
    }
  });

  it('合并格重叠必须报错并指出冲突双方', () => {
    const r = parseDraft(load('invalid-overlap.json'));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.join(' ')).toContain('数据区重叠');
    }
  });

  it('表头空洞（缺一个内层格）报错', () => {
    const raw = draft({
      columnHeaders: [
        { id: 'h0', text: '外', layer: 0, start: 0, span: 2 },
        { id: 'h1', text: '内1', layer: 1, start: 0 },
      ],
    });
    const r = parseDraft(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(' ')).toContain('上方列表头存在空洞');
  });

  it('跨层表头合法：layerSpan=2 一次覆盖两层', () => {
    const raw = draft({
      columnHeaders: [
        { id: 'big', text: '纵贯', layer: 0, start: 0, span: 1, layerSpan: 2 },
        { id: 'h0', text: '外2', layer: 0, start: 1 },
        { id: 'h2', text: '内2', layer: 1, start: 1 },
      ],
    });
    const r = parseDraft(raw);
    expect(r.ok).toBe(true);
  });

  it('稳定编号缺失/重复/长度不符均报错', () => {
    expect(parseDraft(draft({ rowIds: ['r1', 'r1'] })).ok).toBe(false);
    expect(parseDraft(draft({ colIds: ['c1'] })).ok).toBe(false);
    const r = parseDraft(draft({ cells: [{ rowId: 'rx', colId: 'c1', value: 'x' }] }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(' ')).toContain('不在行稳定编号中');
  });

  it('越界合并格报错', () => {
    const raw = draft({
      cells: [
        { rowId: 'r1', colId: 'c1', value: 'a' },
        { rowId: 'r1', colId: 'c2', value: 'b' },
        { rowId: 'r2', colId: 'c1', value: 'c' },
        { rowId: 'r2', colId: 'c2', value: '越界', width: 2 },
      ],
    });
    const r = parseDraft(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(' ')).toContain('横向越界');
  });

  it('cellAt 让合并矩形内每个单格都能查到所属格', () => {
    const r = parseDraft(load('draft-a.json'));
    if (!r.ok) throw new Error('A 稿应合法');
    const layout = r.layout;
    const merged = layout.cellAt[2][0];
    expect(merged.colId).toBe('Q1');
    expect(layout.cellAt[2][1]).toBe(merged);
  });
});
