import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseDraft } from '../src/parse';
import { applyErrata, formatValue } from '../src/errata';
import type { ApplyErrataResult, CellValue, ErrataEntry, Layout, RawDataCell, RawDraft } from '../src/types';

function assertOk(res: ApplyErrataResult): asserts res is Extract<ApplyErrataResult, { ok: true }> {
  if (!res.ok) throw new Error(res.rejections.map((x) => `[${x.rowId}/${x.colId}] ${x.reason}`).join('；'));
}

function layoutOf(raw: RawDraft): Layout {
  const r = parseDraft(raw);
  if (!r.ok) throw new Error(r.errors.join('；'));
  return r.layout;
}

const here = dirname(fileURLToPath(import.meta.url));
const sample = (name: string): RawDraft =>
  JSON.parse(readFileSync(join(here, '..', 'samples', name), 'utf8')) as RawDraft;

function entry(rowId: string, colId: string, oldValue: CellValue, newValue: CellValue): ErrataEntry {
  return { rowId, colId, oldValue, newValue };
}

/** 从输出 cells 还原单格值网格，便于断言 */
function gridOf(raw: RawDraft): CellValue[][] {
  const layout = layoutOf(raw);
  const grid: CellValue[][] = Array.from({ length: raw.rowCount }, () =>
    Array.from({ length: raw.colCount }, () => null),
  );
  for (const cell of layout.cells) {
    for (const p of cell.covers) grid[p.rowIndex][p.colIndex] = cell.rawValue;
  }
  return grid;
}

function cellMap(raw: RawDraft): Map<string, RawDataCell> {
  const map = new Map<string, RawDataCell>();
  for (const c of raw.cells ?? []) map.set(`${c.rowId}/${c.colId}`, c);
  return map;
}

describe('applyErrata：双稿复核与整批退回', () => {
  it('位置在当前 A 稿缺失：指出该处并退回，A 结构不动', () => {
    const a = sample('draft-a.json');
    const b = sample('draft-b.json');
    const res = applyErrata(layoutOf(a), a, layoutOf(b), [
      entry('rX', 'Q1', '10', '10'),
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.rejections).toHaveLength(1);
      expect(res.rejections[0].rowId).toBe('rX');
      expect(res.rejections[0].reason).toContain('A 稿已缺失');
    }
  });

  it('位置在当前 B 稿缺失：指出该处并退回', () => {
    const a = sample('draft-a.json');
    const b = JSON.parse(JSON.stringify(sample('draft-b.json'))) as RawDraft;
    b.colIds = ['Q3', 'Q4', 'Q1', 'Qx'];
    // 重排后把所有 Q2 改成 Qx 以保持结构完整
    b.cells = (b.cells ?? []).map((c) => (c.colId === 'Q2' ? { ...c, colId: 'Qx' } : c));
    const res = applyErrata(layoutOf(a), a, layoutOf(b), [
      entry('r1', 'Q2', '12', '12'),
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.rejections[0].reason).toContain('B 稿已缺失');
      expect(res.rejections[0].colId).toBe('Q2');
    }
  });

  it('清单原值与当前 A 实际值不一致（A 已被改动）：指出并退回', () => {
    const a = sample('draft-a.json');
    const b = sample('draft-b.json');
    const res = applyErrata(layoutOf(a), a, layoutOf(b), [
      entry('r1', 'Q1', '被改过的旧值', '10'),
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.rejections[0].reason).toContain('不一致');
      expect(res.rejections[0].reason).toContain('当前 A 稿实际值');
    }
  });

  it('清单更正值与当前 B 实际值不一致（B 已被改动）：指出并退回', () => {
    const a = sample('draft-a.json');
    const b = sample('draft-b.json');
    const res = applyErrata(layoutOf(a), a, layoutOf(b), [
      entry('r1', 'Q4', '11', '过期的更正值'),
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.rejections[0].reason).toContain('当前 B 稿实际值');
  });

  it('多处问题一次全部列出，并整批退回（不返回更正稿）', () => {
    const a = sample('draft-a.json');
    const b = sample('draft-b.json');
    const res = applyErrata(layoutOf(a), a, layoutOf(b), [
      entry('r1', 'Q1', '错原值', '10'),
      entry('r9', 'Q1', 'x', 'y'),
      entry('r1', 'Q4', '11', '错更正值'),
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.rejections).toHaveLength(3);
  });
});

describe('applyErrata：成功路径与类型保留', () => {
  it('示例稿：只改所选单格，行列重排与未选位置保持 A 当前布局', () => {
    const a = sample('draft-a.json');
    const b = sample('draft-b.json');
    // 选 r1/Q4（A=11，B=11（改））与 r4/Q3（A 属“跨季合并”，B=43）
    const res = applyErrata(layoutOf(a), a, layoutOf(b), [
      entry('r1', 'Q4', '11', '11（改）'),
      entry('r4', 'Q3', '跨季合并', '43'),
    ]);
    expect(res.ok).toBe(true);
    assertOk(res);
    const grid = gridOf(res.corrected);
    const la = layoutOf(a);
    const r1 = la.rowIds.indexOf('r1');
    const r4 = la.rowIds.indexOf('r4');
    const q3 = la.colIds.indexOf('Q3');
    const q4 = la.colIds.indexOf('Q4');
    expect(grid[r1][q4]).toBe('11（改）');
    expect(grid[r4][q3]).toBe('43');
    // 未选位置原值保留
    expect(grid[r1][la.colIds.indexOf('Q1')]).toBe('10');
    expect(grid[r4][la.colIds.indexOf('Q4')]).toBe('44');
    // A 的行列顺序未被 B 的重排带走
    expect(res.corrected.rowIds).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(res.corrected.colIds).toEqual(['Q1', 'Q2', 'Q3', 'Q4']);
    // 输出稿自身可再次通过完整校验
    expect(parseDraft(res.corrected).ok).toBe(true);
  });

  it('保留 JSON 值类型：数字/布尔/null/字符串各归各位，缺省值按 null', () => {
    const headers: Pick<RawDraft, 'columnHeaders' | 'rowHeaders'> = {
      columnHeaders: [
        { text: '外', layer: 0, start: 0, span: 2 },
        { text: '内1', layer: 1, start: 0 },
        { text: '内2', layer: 1, start: 1 },
      ],
      rowHeaders: [
        { text: '行外', layer: 0, start: 0, span: 2 },
        { text: '行1', layer: 1, start: 0 },
        { text: '行2', layer: 1, start: 1 },
      ],
    };
    const a: RawDraft = {
      name: 'typed-a',
      rowCount: 2,
      colCount: 2,
      rowIds: ['r1', 'r2'],
      colIds: ['c1', 'c2'],
      ...headers,
      cells: [
        { rowId: 'r1', colId: 'c1', value: 1 },
        { rowId: 'r1', colId: 'c2', value: true },
        { rowId: 'r2', colId: 'c1' }, // 缺省 -> null
        { rowId: 'r2', colId: 'c2', value: 'str' },
      ],
    };
    const b: RawDraft = {
      ...JSON.parse(JSON.stringify(a)),
      name: 'typed-b',
      cells: [
        { rowId: 'r1', colId: 'c1', value: '1' }, // 数字变字符串，类型必须保留为字符串
        { rowId: 'r1', colId: 'c2', value: false },
        { rowId: 'r2', colId: 'c1', value: 0 }, // null 变数字
        { rowId: 'r2', colId: 'c2', value: null }, // 字符串变 null
      ],
    };
    const res = applyErrata(layoutOf(a), a, layoutOf(b), [
      entry('r1', 'c1', 1, '1'),
      entry('r1', 'c2', true, false),
      entry('r2', 'c1', null, 0),
      entry('r2', 'c2', 'str', null),
    ]);
    expect(res.ok).toBe(true);
    assertOk(res);
    const grid = gridOf(res.corrected);
    expect(grid[0][0]).toBe('1');
    expect(typeof grid[0][0]).toBe('string');
    expect(grid[0][1]).toBe(false);
    expect(grid[1][0]).toBe(0);
    expect(grid[1][1]).toBeNull();
    // 序列化后类型仍可往返
    const reparsed = JSON.parse(res.source) as RawDraft;
    const m = cellMap(reparsed);
    expect(m.get('r1/c1')!.value).toBe('1');
    expect(m.get('r2/c2')!.value).toBeNull();
    expect(m.has('r2/c1')).toBe(true);
  });

  it('值未变化的条目也通过复核，且不产生无谓拆分', () => {
    const a = sample('draft-a.json');
    const b = sample('draft-b.json');
    const res = applyErrata(layoutOf(a), a, layoutOf(b), [
      entry('r1', 'Q1', '10', '10'), // A、B 同值
    ]);
    expect(res.ok).toBe(true);
    assertOk(res);
    expect(res.splitCells).toEqual([]);
    const m = cellMap(res.corrected);
    // r3 的两个合并格原样保留
    expect(m.get('r3/Q1')!.width).toBe(2);
    expect(m.get('r3/Q3')!.width).toBe(2);
  });
});

describe('applyErrata：合并格拆成数量最少的同值矩形', () => {
  function mergedDraft(values: CellValue[], width = 2, height = 2): RawDraft {
    // 2x2 合并格 + 周围补足，保证无空洞
    return {
      name: 'merge',
      rowCount: 3,
      colCount: 3,
      rowIds: ['r1', 'r2', 'r3'],
      colIds: ['c1', 'c2', 'c3'],
      columnHeaders: [
        { text: '外', layer: 0, start: 0, span: 3 },
        { text: 'a', layer: 1, start: 0 },
        { text: 'b', layer: 1, start: 1 },
        { text: 'c', layer: 1, start: 2 },
      ],
      rowHeaders: [
        { text: '行外', layer: 0, start: 0, span: 3 },
        { text: '甲', layer: 1, start: 0 },
        { text: '乙', layer: 1, start: 1 },
        { text: '丙', layer: 1, start: 2 },
      ],
      cells: [
        { rowId: 'r1', colId: 'c1', value: values[0], width, height },
        { rowId: 'r1', colId: 'c3', value: 'x' },
        { rowId: 'r2', colId: 'c3', value: 'x' },
        { rowId: 'r3', colId: 'c1', value: 'x' },
        { rowId: 'r3', colId: 'c2', value: 'x' },
        { rowId: 'r3', colId: 'c3', value: 'x' },
      ],
    };
  }

  /** 与 mergedDraft 同布局，但把 2x2 区域拆成四个单格、按 values 给值（用于 B 稿） */
  function splitDraft(values: CellValue[]): RawDraft {
    const d = mergedDraft(values);
    d.cells = [
      { rowId: 'r1', colId: 'c1', value: values[0] },
      { rowId: 'r1', colId: 'c2', value: values[1] },
      { rowId: 'r2', colId: 'c1', value: values[2] },
      { rowId: 'r2', colId: 'c2', value: values[3] },
      ...d.cells!.slice(1),
    ];
    return d;
  }

  it('2x2 中改 1 个角格：L 形同值区最少需 3 个同值矩形（非 4 个单格）', () => {
    const a = mergedDraft(['v', 'v', 'v', 'v']);
    const bGrid = splitDraft(['v', 'v', 'v', '新']);
    const res = applyErrata(layoutOf(a), a, layoutOf(bGrid), [entry('r2', 'c2', 'v', '新')]);
    expect(res.ok).toBe(true);
    assertOk(res);
    const m = cellMap(res.corrected);
    // 原 2x2 区域：L 形的三个 v 无法用两个矩形覆盖，最优为 3 个矩形（2 格竖条 + 1 单格 + 新单格）
    const inside = [...m.values()].filter(
      (c) => ['r1', 'r2'].includes(c.rowId) && ['c1', 'c2'].includes(c.colId),
    );
    expect(inside).toHaveLength(3);
    const areas = inside.map((c) => (c.width ?? 1) * (c.height ?? 1)).sort((x, y) => y - x);
    expect(areas).toEqual([2, 1, 1]);
    const single = inside.find((c) => c.rowId === 'r2' && c.colId === 'c2')!;
    expect(single.value).toBe('新');
    expect((single.width ?? 1) * (single.height ?? 1)).toBe(1);
    expect(res.splitCells).toEqual([{ rowId: 'r1', colId: 'c1' }]);
  });

  it('2x2 对角两格改值：剩两个对角同值格无法共矩形，最少 4 个单格', () => {
    const a = mergedDraft(['v', 'v', 'v', 'v']);
    const b = splitDraft(['新', 'v', 'v', '新']);
    const res = applyErrata(layoutOf(a), a, layoutOf(b), [
      entry('r1', 'c1', 'v', '新'),
      entry('r2', 'c2', 'v', '新'),
    ]);
    expect(res.ok).toBe(true);
    assertOk(res);
    const inside = [...cellMap(res.corrected).values()].filter(
      (c) => ['r1', 'r2'].includes(c.rowId) && ['c1', 'c2'].includes(c.colId),
    );
    expect(inside).toHaveLength(4);
    expect(inside.every((c) => (c.width ?? 1) === 1 && (c.height ?? 1) === 1)).toBe(true);
  });

  it('改后仍同值的合并格不拆；只拆受影响的那个', () => {
    const a = sample('draft-a.json');
    const b = sample('draft-b.json');
    // r4/Q2 锚点的“跨季合并”(Q2-Q3) 中改 Q3；r3 的两个合并格不受影响
    const res = applyErrata(layoutOf(a), a, layoutOf(b), [
      entry('r4', 'Q3', '跨季合并', '43'),
    ]);
    expect(res.ok).toBe(true);
    assertOk(res);
    const m = cellMap(res.corrected);
    expect(m.get('r3/Q1')!.width).toBe(2);
    expect(m.get('r3/Q3')!.width).toBe(2);
    const region = [...m.values()].filter((c) => c.rowId === 'r4' && ['Q2', 'Q3'].includes(c.colId));
    expect(region).toHaveLength(2);
  });

  it('待拆格宽或高超过 4：整批退回，A 保留', () => {
    const wide: RawDraft = {
      name: 'wide',
      rowCount: 1,
      colCount: 5,
      rowIds: ['r1'],
      colIds: ['c1', 'c2', 'c3', 'c4', 'c5'],
      columnHeaders: [
        { text: '外', layer: 0, start: 0, span: 5 },
        ...[0, 1, 2, 3, 4].map((i) => ({ text: `h${i}`, layer: 1 as const, start: i })),
      ],
      rowHeaders: [
        { text: '行外', layer: 0, start: 0 },
        { text: '行内', layer: 1, start: 0 },
      ],
      cells: [{ rowId: 'r1', colId: 'c1', value: 'v', width: 5 }],
    };
    const wideB: RawDraft = {
      ...JSON.parse(JSON.stringify(wide)),
      cells: wide.colIds!.map((c) => ({
        rowId: 'r1',
        colId: c,
        value: c === 'c2' ? '新' : 'v',
      })),
    };
    const res = applyErrata(layoutOf(wide), wide, layoutOf(wideB), [entry('r1', 'c2', 'v', '新')]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.rejections[0].reason).toContain('超过 4');
      expect(res.rejections[0].rowId).toBe('r1');
    }
  });

  it('高 5 的纵向合并格同样退回', () => {
    const tall: RawDraft = {
      name: 'tall',
      rowCount: 5,
      colCount: 1,
      rowIds: ['a', 'b', 'c', 'd', 'e'],
      colIds: ['x'],
      columnHeaders: [
        { text: '外', layer: 0, start: 0 },
        { text: '内', layer: 1, start: 0 },
      ],
      rowHeaders: [
        { text: '行外', layer: 0, start: 0, span: 5 },
        ...[0, 1, 2, 3, 4].map((i) => ({ text: `r${i}`, layer: 1 as const, start: i })),
      ],
      cells: [{ rowId: 'a', colId: 'x', value: 'v', height: 5 }],
    };
    const tallB: RawDraft = {
      ...JSON.parse(JSON.stringify(tall)),
      cells: tall.rowIds!.map((r) => ({ rowId: r, colId: 'x', value: r === 'c' ? '新' : 'v' })),
    };
    const res = applyErrata(layoutOf(tall), tall, layoutOf(tallB), [entry('c', 'x', 'v', '新')]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.rejections[0].reason).toContain('超过 4');
  });
});

describe('applyErrata：边界规模、表头往返与展示', () => {
  it('formatValue：null/字符串/数字/布尔各有稳定展示', () => {
    expect(formatValue(null)).toContain('null');
    expect(formatValue('abc')).toBe('"abc"');
    expect(formatValue(42)).toBe('42');
    expect(formatValue(true)).toBe('true');
  });

  it('4x4 合并格改 1 格：穷举在限定规模内快速给出最少矩形（12+3+1 三个）', () => {
    const size = 4;
    const mk = (split: boolean): RawDraft => ({
      name: 'four',
      rowCount: size,
      colCount: size,
      rowIds: ['r1', 'r2', 'r3', 'r4'],
      colIds: ['c1', 'c2', 'c3', 'c4'],
      columnHeaders: [
        { text: '外', layer: 0, start: 0, span: size },
        ...[0, 1, 2, 3].map((i) => ({ text: `h${i}`, layer: 1 as const, start: i })),
      ],
      rowHeaders: [
        { text: '行外', layer: 0, start: 0, span: size },
        ...[0, 1, 2, 3].map((i) => ({ text: `r${i}`, layer: 1 as const, start: i })),
      ],
      cells: split
        ? [
            ...Array.from({ length: size * size }, (_, i) => ({
              rowId: ['r1', 'r2', 'r3', 'r4'][Math.floor(i / size)],
              colId: ['c1', 'c2', 'c3', 'c4'][i % size],
              value: i === size * size - 1 ? '新' : 'v',
            })),
          ]
        : [{ rowId: 'r1', colId: 'c1', value: 'v', width: size, height: size }],
    });
    const a = mk(false);
    const b = mk(true);
    const started = Date.now();
    const res = applyErrata(layoutOf(a), a, layoutOf(b), [entry('r4', 'c4', 'v', '新')]);
    const elapsed = Date.now() - started;
    expect(res.ok).toBe(true);
    expect(elapsed).toBeLessThan(2000);
    assertOk(res);
    // 右下角单格不同：最优为 12+3+1 三个同值矩形（L 形无法用两个矩形覆盖）
    const outCells = res.corrected.cells!;
    expect(outCells).toHaveLength(3);
    const areas = outCells
      .map((c) => (c.width ?? 1) * (c.height ?? 1))
      .sort((x, y) => y - x);
    expect(areas).toEqual([12, 3, 1]);
    const single = outCells.find((c) => (c.width ?? 1) * (c.height ?? 1) === 1)!;
    expect(single.rowId).toBe('r4');
    expect(single.colId).toBe('c4');
    expect(single.value).toBe('新');
  });

  it('表头原样导出：跨层合并、显式 id、空文本都能往返', () => {
    const a: RawDraft = {
      name: 'hdr',
      rowCount: 1,
      colCount: 2,
      rowIds: ['r'],
      colIds: ['c1', 'c2'],
      columnHeaders: [
        { id: 'big', text: '纵贯', layer: 0, start: 0, layerSpan: 2 },
        { id: 'h0', text: '外2', layer: 0, start: 1 },
        { id: 'h2', text: '', layer: 1, start: 1 },
      ],
      rowHeaders: [
        { text: '行外', layer: 0, start: 0 },
        { text: '行内', layer: 1, start: 0 },
      ],
      cells: [
        { rowId: 'r', colId: 'c1', value: 'a' },
        { rowId: 'r', colId: 'c2', value: 'b' },
      ],
    };
    const b: RawDraft = {
      ...JSON.parse(JSON.stringify(a)),
      cells: [
        { rowId: 'r', colId: 'c1', value: 'a' },
        { rowId: 'r', colId: 'c2', value: 'B' },
      ],
    };
    const res = applyErrata(layoutOf(a), a, layoutOf(b), [entry('r', 'c2', 'b', 'B')]);
    expect(res.ok).toBe(true);
    assertOk(res);
    const ch = res.corrected.columnHeaders!;
    expect(ch.find((h) => h.id === 'big')).toMatchObject({ layer: 0, start: 0, layerSpan: 2 });
    expect(ch.find((h) => h.id === 'h2')!.text).toBe('');
    expect(parseDraft(res.corrected).ok).toBe(true);
  });

  it('合并格上登记同值条目不触发拆分，合并矩形完整保留', () => {
    const a = sample('draft-a.json');
    const b = sample('draft-b.json');
    // r3/Q1 在 A、B 都是“半年合并-东”（B 中同样是 width=2 的合并格）
    const res = applyErrata(layoutOf(a), a, layoutOf(b), [
      entry('r3', 'Q2', '半年合并-东', '半年合并-东'),
    ]);
    expect(res.ok).toBe(true);
    assertOk(res);
    expect(res.splitCells).toEqual([]);
    expect(cellMap(res.corrected).get('r3/Q1')!.width).toBe(2);
  });

  it('演示样例 errata-demo：类型保留 + 合并格拆分 + 未选位置不动，一次跑通', () => {
    const a = sample('errata-demo-a.json');
    const b = sample('errata-demo-b.json');
    const la = layoutOf(a);
    const lb = layoutOf(b);
    const picks: Array<[string, string]> = [
      ['r1', 'c1'],
      ['r1', 'c2'],
      ['r1', 'c3'],
      ['r2', 'c1'],
      ['r2', 'c2'],
      ['r2', 'c3'],
      ['r3', 'c2'],
    ];
    const rawOf = (l: Layout, r: string, c: string): CellValue => {
      const cell = l.cellAt[l.rowIds.indexOf(r)][l.colIds.indexOf(c)];
      return cell.rawValue;
    };
    const entries = picks.map(([r, c]) => entry(r, c, rawOf(la, r, c), rawOf(lb, r, c)));
    const res = applyErrata(la, a, lb, entries);
    expect(res.ok).toBe(true);
    assertOk(res);
    const m = cellMap(res.corrected);
    // 类型保留
    expect(m.get('r1/c1')!.value).toBe(101);
    expect(typeof m.get('r1/c1')!.value).toBe('number');
    expect(m.get('r1/c2')!.value).toBe(false);
    expect(m.get('r3/c3')!.value).toBeNull();
    // 原 r2 的 c1-c2 合并已拆成两个单格
    expect(m.get('r2/c1')!.width).toBeUndefined();
    expect(m.get('r2/c2')!.value).toBe('拆出的新值');
    // 未选位置 r3/c1 原样保留（字符串 "300"，不是数字）
    expect(m.get('r3/c1')!.value).toBe('300');
    // 产物可再次完整校验
    expect(parseDraft(res.corrected).ok).toBe(true);
  });
});
