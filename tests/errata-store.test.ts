import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  addErrataEntry,
  applyErrataBatch,
  clearErrata,
  initialState,
  loadDraft,
  moveLanding,
  removeErrataEntry,
  switchSlot,
} from '../src/store';
import { parseDraft } from '../src/parse';
import type { RawDraft } from '../src/types';

const here = dirname(fileURLToPath(import.meta.url));
const src = (name: string): string => readFileSync(join(here, '..', 'samples', name), 'utf8');

function bothLoaded(): ReturnType<typeof initialState> {
  let s = initialState();
  s = loadDraft(s, 'A', src('draft-a.json'));
  s = loadDraft(s, 'B', src('draft-b.json'));
  return s;
}

describe('勘误清单状态机', () => {
  it('登记：取当前 A 落点的原值与 B 稿同编号更正值；重复登记刷新该条', () => {
    let s = bothLoaded();
    // 落点 r1/Q1：A=10，B=10（同值）
    s = addErrataEntry(s, { rowId: 'r1', colId: 'Q1' });
    expect(s.errata).toEqual([{ rowId: 'r1', colId: 'Q1', oldValue: '10', newValue: '10' }]);
    // 走到 r1/Q4：A=11，B=11（改）
    s = moveLanding(s, 'right');
    s = moveLanding(s, 'right');
    s = moveLanding(s, 'right');
    expect(s.landing).toEqual({ rowId: 'r1', colId: 'Q4' });
    s = addErrataEntry(s, s.landing!);
    expect(s.errata).toHaveLength(2);
    expect(s.errata[1]).toEqual({ rowId: 'r1', colId: 'Q4', oldValue: '11', newValue: '11（改）' });
    // 同位置再登记：不新增
    s = addErrataEntry(s, { rowId: 'r1', colId: 'Q4' });
    expect(s.errata).toHaveLength(2);
  });

  it('B 稿缺该位置时拒绝登记并说明', () => {
    let s = initialState();
    s = loadDraft(s, 'A', src('draft-a.json'));
    const mutated = JSON.parse(src('draft-b.json')) as RawDraft;
    mutated.colIds = ['Q3', 'Q4', 'Q1', 'Qx'];
    mutated.cells = (mutated.cells ?? []).map((c) => (c.colId === 'Q2' ? { ...c, colId: 'Qx' } : c));
    s = loadDraft(s, 'B', JSON.stringify(mutated));
    s = addErrataEntry(s, { rowId: 'r1', colId: 'Q2' });
    expect(s.errata).toHaveLength(0);
    expect(s.notice).toContain('B 稿缺少位置');
  });

  it('移除单条与清空', () => {
    let s = bothLoaded();
    s = addErrataEntry(s, { rowId: 'r1', colId: 'Q1' });
    s = addErrataEntry(s, { rowId: 'r1', colId: 'Q4' });
    s = removeErrataEntry(s, 'r1', 'Q1');
    expect(s.errata.map((e) => e.colId)).toEqual(['Q4']);
    s = clearErrata(s);
    expect(s.errata).toEqual([]);
    expect(s.correctedSource).toBeNull();
  });

  it('空清单或缺一稿时应用被拒绝', () => {
    let s = bothLoaded();
    const out = applyErrataBatch(s);
    expect(out.result.ok).toBe(false);
    expect(out.state.slots.A.layout!.name).toContain('初稿 A');

    let s2 = initialState();
    s2 = loadDraft(s2, 'A', src('draft-a.json'));
    s2 = addErrataEntry(s2, { rowId: 'r1', colId: 'Q1' }); // B 未载入，登记不会成功
    expect(s2.errata).toHaveLength(0);
  });
});

describe('applyErrataBatch：退回与成功替换 A 稿', () => {
  it('应用成功：A 槽替换为更正版、清单清空、产出可再次载入的 JSON，落点续读', () => {
    let s = bothLoaded();
    // 走到 r1/Q4 并登记
    s = moveLanding(s, 'right');
    s = moveLanding(s, 'right');
    s = moveLanding(s, 'right');
    s = addErrataEntry(s, s.landing!);
    expect(s.landing).toEqual({ rowId: 'r1', colId: 'Q4' });

    const out = applyErrataBatch(s);
    expect(out.result.ok).toBe(true);
    s = out.state;
    // A 已被更正版替换
    expect(s.slots.A.layout!.name).toContain('勘误版');
    // 落点编号保持，朗读值已更新
    expect(s.landing).toEqual({ rowId: 'r1', colId: 'Q4' });
    expect(s.announcement).toContain('11（改）');
    // 清单已清空，导出 JSON 可再次完整解析
    expect(s.errata).toEqual([]);
    expect(s.correctedSource).not.toBeNull();
    const reparsed = parseDraft(JSON.parse(s.correctedSource!));
    expect(reparsed.ok).toBe(true);
    // 导出文本与 A 槽源一致，可直接粘回输入框载入
    expect(s.slots.A.source).toBe(s.correctedSource);
  });

  it('清单登记后 A 稿被替换：旧清单自动作废', () => {
    let s = bothLoaded();
    s = addErrataEntry(s, { rowId: 'r1', colId: 'Q1' });
    expect(s.errata).toHaveLength(1);
    s = loadDraft(s, 'A', src('draft-a.json')); // 重新载入 A
    expect(s.errata).toEqual([]);
    expect(s.correctedSource).toBeNull();
  });

  it('漂移复核：登记后 B 稿被改，应用时指出该处并整批退回，A 稿保留', () => {
    let s = bothLoaded();
    s = addErrataEntry(s, { rowId: 'r1', colId: 'Q4' }); // A=11 -> B=11（改）
    // 用一份把 r1/Q4 改成别的值的 B 替换（保持结构合法，编号齐全）
    const mutated = JSON.parse(src('draft-b.json')) as RawDraft;
    mutated.cells = (mutated.cells ?? []).map((c) =>
      c.rowId === 'r1' && c.colId === 'Q4' ? { ...c, value: '又变了' } : c,
    );
    s = loadDraft(s, 'B', JSON.stringify(mutated));
    const nameBefore = s.slots.A.layout!.name;
    const out = applyErrataBatch(s);
    expect(out.result.ok).toBe(false);
    if (!out.result.ok) {
      expect(out.result.rejections[0].reason).toContain('不一致');
      expect(out.result.rejections[0].rowId).toBe('r1');
    }
    s = out.state;
    expect(s.slots.A.layout!.name).toBe(nameBefore); // 当前 A 稿原样保留
    expect(s.errata).toHaveLength(1); // 清单保留，便于校对员修正
    expect(s.notice).toContain('整批退回');
  });

  it('整批原子性：两条中一条漂移，另一条也不得落盘', () => {
    let s = bothLoaded();
    s = addErrataEntry(s, { rowId: 'r1', colId: 'Q1' }); // 同值条目
    s = addErrataEntry(s, { rowId: 'r1', colId: 'Q4' }); // 待改条目
    const mutated = JSON.parse(src('draft-b.json')) as RawDraft;
    mutated.cells = (mutated.cells ?? []).map((c) =>
      c.rowId === 'r1' && c.colId === 'Q4' ? { ...c, value: '漂移' } : c,
    );
    s = loadDraft(s, 'B', JSON.stringify(mutated));
    const before = JSON.stringify(s.slots.A.raw);
    const out = applyErrataBatch(s);
    expect(out.result.ok).toBe(false);
    expect(JSON.stringify(out.state.slots.A.raw)).toBe(before);
  });

  it('在 B 稿视角登记：仍按稳定编号取两稿同位置值，清单与活动槽无关', () => {
    let s = bothLoaded();
    s = switchSlot(s, 'B');
    expect(s.active).toBe('B');
    s = addErrataEntry(s, { rowId: 'r1', colId: 'Q1' });
    expect(s.errata).toEqual([{ rowId: 'r1', colId: 'Q1', oldValue: '10', newValue: '10' }]);
  });
});
