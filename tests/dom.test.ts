// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mount, type MountedApp } from '../src/app';

const here = dirname(fileURLToPath(import.meta.url));
const src = (name: string): string => readFileSync(join(here, '..', 'samples', name), 'utf8');

let root: HTMLElement;
let app: MountedApp;
let get: (sel: string) => HTMLElement;

beforeEach(() => {
  // 每个用例彻底重建文档，避免焦点/事件与 DOM 残留串扰
  document.documentElement.innerHTML = '<head></head><body><div id="app"></div></body>';
  root = document.querySelector<HTMLElement>('#app')!;
  app = mount(root);
  get = (sel: string): HTMLElement => {
    const el = root.querySelector<HTMLElement>(sel);
    if (!el) throw new Error(`缺少元素 ${sel}`);
    return el;
  };
});

afterEach(() => {
  app.dispose();
});

function loadByButton(slot: 'A' | 'B'): void {
  root.querySelector<HTMLButtonElement>(`button[data-action="load"][data-slot="${slot}"]`)!.click();
}

function fireKey(el: EventTarget, key: string): void {
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

describe('DOM 端到端：挂载、合并格导航、aria-live 播报', () => {
  it('挂载后展示输入区、两个 aria-live 区域与禁用的导航按钮', () => {
    expect(root.querySelectorAll('textarea.json-input').length).toBe(2);
    expect(get('#live-announce').getAttribute('aria-live')).toBe('polite');
    expect(get('#live-alert').getAttribute('aria-live')).toBe('assertive');
    expect(get('#table-host').textContent).toContain('请先载入');
    root.querySelectorAll<HTMLButtonElement>('.nav-row button[data-dir]').forEach((b) => {
      expect(b.disabled).toBe(true);
    });
  });

  it('载入 A 稿：渲染两层表头、合并格 rowspan/colspan、落点高亮', () => {
    const ta = root.querySelector<HTMLTextAreaElement>('textarea[data-slot="A"]')!;
    ta.value = src('draft-a.json');
    loadByButton('A');

    const table = get('table.proof');
    expect(table.querySelectorAll('thead tr').length).toBe(2);
    // r3/Q1 合并宽 2：渲染为 colspan=2，且 Q2 位置不再有独立 td
    const merged = table.querySelector<HTMLTableCellElement>('td[data-anchor-row="r3"][data-anchor-col="Q1"]')!;
    expect(merged.colSpan).toBe(2);
    expect(table.querySelector('td[data-anchor-row="r3"][data-anchor-col="Q2"]')).toBeNull();
    // 初始落点在左上角 r1/Q1 并高亮
    const landing = table.querySelector<HTMLTableCellElement>('td[data-anchor-row="r1"][data-anchor-col="Q1"]')!;
    expect(landing.classList.contains('landing')).toBe(true);
    expect(landing.tabIndex).toBe(0);
    // 左上角落点编号与读屏文案
    expect(get('#r-landing').textContent).toContain('r1');
    expect(get('#r-landing').textContent).toContain('Q1');
    expect(get('#r-text').textContent).toBe('食品类，坚果，东区，一季度，10');
    expect(get('#live-announce').textContent).toBe('食品类，坚果，东区，一季度，10');
  });

  it('键盘进出合并格：right 跨过 r3 合并矩形，再 left 回到成员单格', () => {
    root.querySelector<HTMLTextAreaElement>('textarea[data-slot="A"]')!.value = src('draft-a.json');
    loadByButton('A');

    // 点到 r3/Q1（合并格锚点）
    root.querySelector<HTMLElement>('td[data-anchor-row="r3"][data-anchor-col="Q1"]')!.click();
    expect(get('#r-landing').textContent).toContain('r3');
    expect(get('#r-landing').textContent).toContain('Q1');

    // 右移：一次跳出当前矩形，落到 r3/Q3（下一矩形锚点）
    const cell = get('td.cell.landing');
    fireKey(cell, 'ArrowRight');
    expect(get('#r-landing').textContent).toContain('Q3');
    expect(get('#r-text').textContent).toContain('半年合并-西');

    // 左移：先落 Q2（左侧矩形的右成员单格），读格值仍是“半年合并-东”，列表头变二季度
    fireKey(get('td.cell.landing'), 'ArrowLeft');
    expect(get('#r-landing').textContent).toContain('Q2');
    expect(get('#r-text').textContent).toBe('日用类，纸巾，东区，二季度，半年合并-东');
    expect(get('#live-announce').textContent).toBe(get('#r-text').textContent);
  });

  it('纵向合并格（动态载入的 height=2 数据）一次跳出', () => {
    const vertical = JSON.stringify({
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
        { text: '行外', layer: 0, start: 0, span: 3 },
        { text: '甲', layer: 1, start: 0 },
        { text: '乙', layer: 1, start: 1 },
        { text: '丙', layer: 1, start: 2 },
      ],
      cells: [
        { rowId: 'a', colId: 'x', value: '纵并', height: 2 },
        { rowId: 'c', colId: 'x', value: '尾' },
      ],
    });
    root.querySelector<HTMLTextAreaElement>('textarea[data-slot="A"]')!.value = vertical;
    loadByButton('A');
    const first = get('td.cell.landing') as HTMLTableCellElement;
    expect(first.rowSpan).toBe(2);
    fireKey(first, 'ArrowDown');
    expect(get('#r-landing').textContent).toContain('c');
    expect(get('#r-text').textContent).toContain('尾');
    fireKey(get('td.cell.landing'), 'ArrowUp');
    expect(get('#r-landing').textContent).toContain('b'); // 合并矩形外侧第一格
    expect(get('#r-text').textContent).toContain('纵并');
  });

  it('换稿：A→B 按编号续读；再用坏稿替换 A 被拒绝，界面留原稿原落点，assertive 区提示', () => {
    const taA = root.querySelector<HTMLTextAreaElement>('textarea[data-slot="A"]')!;
    const taB = root.querySelector<HTMLTextAreaElement>('textarea[data-slot="B"]')!;
    taA.value = src('draft-a.json');
    loadByButton('A');

    // 走到 r2/Q2
    get('td[data-anchor-row="r2"][data-anchor-col="Q2"]').click();
    expect(get('#r-landing').textContent).toContain('r2');

    taB.value = src('draft-b.json');
    loadByButton('B');
    root.querySelector<HTMLButtonElement>('button[data-action="switch"][data-slot="B"]')!.click();
    expect(get('#r-slot').textContent).toContain('稿件 B');
    expect(get('#r-landing').textContent).toContain('r2');
    expect(get('#r-landing').textContent).toContain('Q2');
    expect(get('#r-text').textContent).toBe('食品类，饮料，东区，二季度，22');
    // B 稿中 r2 位于最后一行（行序已重排），证明渲染的是新布局
    const rows = root.querySelectorAll('tbody tr');
    const lastRowCells = rows[rows.length - 1].querySelectorAll('th,td');
    expect(lastRowCells[lastRowCells.length - 1].textContent).toBe('22');

    // 用空洞坏稿替换 A：A 槽保留旧稿，切回 A 仍在原落点；assertive 播报原因
    taA.value = src('invalid-hole.json');
    loadByButton('A');
    expect(get('#live-alert').textContent).toContain('未更新');
    expect(get('#live-alert').textContent).toContain('空洞');
    expect(get('#notice').className).toContain('error');
    // A 槽状态文本仍是错误提示，但内部布局未被覆盖
    root.querySelector<HTMLButtonElement>('button[data-action="switch"][data-slot="A"]')!.click();
    expect(get('#r-slot').textContent).toContain('稿件 A');
    expect(get('#r-text').textContent).toBe('食品类，饮料，东区，二季度，22');
  });

  it('坏 JSON 文本不影响当前稿，错误进 assertive 区域', () => {
    const taA = root.querySelector<HTMLTextAreaElement>('textarea[data-slot="A"]')!;
    taA.value = src('draft-a.json');
    loadByButton('A');
    taA.value = '{ broken';
    loadByButton('A');
    expect(get('#live-alert').textContent).toContain('JSON 解析失败');
    expect(get('#r-text').textContent).toBe('食品类，坚果，东区，一季度，10');
  });
});
