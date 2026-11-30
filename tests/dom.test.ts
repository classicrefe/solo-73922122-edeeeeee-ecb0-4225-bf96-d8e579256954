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
    expect(root.querySelectorAll('textarea[data-slot]').length).toBe(2);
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

  describe('勘误工作流', () => {
    function loadBoth(): void {
      root.querySelector<HTMLTextAreaElement>('textarea[data-slot="A"]')!.value = src('draft-a.json');
      loadByButton('A');
      root.querySelector<HTMLTextAreaElement>('textarea[data-slot="B"]')!.value = src('draft-b.json');
      loadByButton('B');
    }

    function errataRows(): number {
      return root.querySelectorAll('#errata-host table.errata-table tbody tr').length;
    }

    it('清单登记、改前改后展示、格上标记与导出区', () => {
      loadBoth();
      const addBtn = get('#btn-add-errata') as HTMLButtonElement;
      const applyBtn = get('#btn-apply-errata') as HTMLButtonElement;
      expect(addBtn.disabled).toBe(false);
      expect(applyBtn.disabled).toBe(true); // 清单为空

      // 初始落点 r1/Q1，登记一条（A、B 同值）
      addBtn.click();
      expect(errataRows()).toBe(1);
      let firstRow = root.querySelector('#errata-host tbody tr')!;
      expect(firstRow.children[0].textContent).toBe('r1');
      expect(firstRow.children[1].textContent).toBe('Q1');
      expect(firstRow.children[2].textContent).toContain('10');
      expect(firstRow.children[3].textContent).toContain('10');
      // 数据格上出现勘误标记
      expect(get('td.cell.errata-marked')).toBeTruthy();

      // 走到 r1/Q4 再登记（A=11，B=11（改））
      const cell = get('td.cell.landing');
      fireKey(cell, 'ArrowRight');
      fireKey(get('td.cell.landing'), 'ArrowRight');
      fireKey(get('td.cell.landing'), 'ArrowRight');
      expect(get('#r-landing').textContent).toContain('Q4');
      addBtn.click();
      expect(errataRows()).toBe(2);
      const rows = root.querySelectorAll('#errata-host tbody tr');
      expect(rows[1].children[2].textContent).toContain('"11"');
      expect(rows[1].children[3].textContent).toContain('11（改）');
      expect(applyBtn.disabled).toBe(false);

      // 移除第一条
      (rows[0].querySelector('button[data-action="remove-errata"]') as HTMLButtonElement).click();
      expect(errataRows()).toBe(1);
    });

    it('换稿到 B 再回 A 后应用：合并格按最少矩形拆开，A 被替换，JSON 可再载入', () => {
      loadBoth();
      // 第一条：r4/Q2，A 属“跨季合并”(Q2-Q3)，B 的 r4/Q2 为“42（原合并已拆开）”
      get('td[data-anchor-row="r4"][data-anchor-col="Q2"]').click();
      expect(get('#r-landing').textContent).toContain('r4');
      (get('#btn-add-errata') as HTMLButtonElement).click();
      // 第二条：普通格 r1/Q4，A=11，B=11（改）
      get('td[data-anchor-row="r1"][data-anchor-col="Q4"]').click();
      (get('#btn-add-errata') as HTMLButtonElement).click();
      expect(errataRows()).toBe(2);

      // 切到 B 稿核对更正值，再切回 A
      root.querySelector<HTMLButtonElement>('button[data-action="switch"][data-slot="B"]')!.click();
      expect(get('#r-slot').textContent).toContain('稿件 B');
      root.querySelector<HTMLButtonElement>('button[data-action="switch"][data-slot="A"]')!.click();
      expect(get('#r-slot').textContent).toContain('稿件 A');

      (get('#btn-apply-errata') as HTMLButtonElement).click();

      // 成功提示进 notice；退回区隐藏；导出区出现且内容是合法 JSON
      expect(get('#notice').textContent).toContain('勘误已应用');
      expect(get('#errata-rejections').hidden).toBe(true);
      const exportTa = get('#corrected-json') as HTMLTextAreaElement;
      expect(exportTa.value).toContain('勘误版');
      const reparsed = JSON.parse(exportTa.value) as { rowIds: string[] };
      expect(reparsed.rowIds).toEqual(['r1', 'r2', 'r3', 'r4']); // A 的行列顺序保留

      // A 稿表格已重渲染：r1/Q4 显示更正值
      const r1q4 = get('td[data-anchor-row="r1"][data-anchor-col="Q4"]');
      expect(r1q4.textContent).toContain('11（改）');
      // 原 r4 的 Q2-Q3 合并已拆成两个单格（Q2 取 B 值，Q3 保留 A 原值 43 之邻——Q3 仍为“跨季合并”旧值）
      expect(get('td[data-anchor-row="r4"][data-anchor-col="Q3"]')).toBeTruthy();
      const q2 = get('td[data-anchor-row="r4"][data-anchor-col="Q2"]') as HTMLTableCellElement;
      expect(q2.colSpan).toBe(1);
      expect(q2.textContent).toContain('42（原合并已拆开）');
      // 未选位置 r3 的合并格原样保留
      const r3 = get('td[data-anchor-row="r3"][data-anchor-col="Q1"]') as HTMLTableCellElement;
      expect(r3.colSpan).toBe(2);
      // 清单已清空
      expect(errataRows()).toBe(0);
      expect(get('#errata-host').textContent).toContain('清单为空');
    });

    it('应用被退回：逐项列出位置与原因，assertive 播报，A 稿表格不变', () => {
      loadBoth();
      get('td[data-anchor-row="r1"][data-anchor-col="Q4"]').click();
      (get('#btn-add-errata') as HTMLButtonElement).click();

      // 把 B 稿换成更正值已漂移的版本（结构仍合法）
      const taB = root.querySelector<HTMLTextAreaElement>('textarea[data-slot="B"]')!;
      const mutated = JSON.parse(taB.value) as Record<string, unknown> & {
        cells: Array<Record<string, unknown>>;
      };
      mutated.cells = mutated.cells.map((c) =>
        c.rowId === 'r1' && c.colId === 'Q4' ? { ...c, value: '漂移值' } : c,
      );
      taB.value = JSON.stringify(mutated);
      loadByButton('B');

      const beforeText = get('td[data-anchor-row="r1"][data-anchor-col="Q4"]').textContent;
      (get('#btn-apply-errata') as HTMLButtonElement).click();

      expect(get('#errata-rejections').hidden).toBe(false);
      expect(get('#errata-rejections').textContent).toContain('r1');
      expect(get('#errata-rejections').textContent).toContain('Q4');
      expect(get('#errata-rejections').textContent).toContain('不一致');
      expect(get('#live-alert').textContent).toContain('整批退回');
      // A 稿保留：值未变、清单仍在
      expect(get('td[data-anchor-row="r1"][data-anchor-col="Q4"]').textContent).toBe(beforeText);
      expect(errataRows()).toBe(1);
      expect(get('#export-block').hidden).toBe(true);
    });
  });
});
