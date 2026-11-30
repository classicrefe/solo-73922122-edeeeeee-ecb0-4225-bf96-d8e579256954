// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// 直接对生产构建产物做端到端冒烟：执行 dist 里的 IIFE 包，挂载到真实 DOM，
// 走“载入双稿 → 登记 → 换稿核对 → 应用勘误 → 导出 JSON 再载入”完整链路。
const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '..', 'dist');
const assetName = readdirSync(join(dist, 'assets')).find((f) => /^index-.*\.js$/.test(f))!;
const bundle = readFileSync(join(dist, 'assets', assetName), 'utf8');
const sampleA = readFileSync(join(here, '..', 'samples', 'draft-a.json'), 'utf8');
const sampleB = readFileSync(join(here, '..', 'samples', 'draft-b.json'), 'utf8');

describe('生产产物 dist 冒烟（真实构建包，非 TS 源码）', () => {
  it('完整勘误链路在构建后的 bundle 上跑通', () => {
    document.documentElement.innerHTML = '<head></head><body><div id="app"></div></body>';
    // 构建产物为自执行 IIFE，入口会自动挂载 #app
    // eslint-disable-next-line no-new-func
    new Function(bundle)();

    const root = document.querySelector<HTMLElement>('#app')!;
    expect(root.innerHTML).toContain('勘误清单');

    const taA = root.querySelector<HTMLTextAreaElement>('textarea[data-slot="A"]')!;
    const taB = root.querySelector<HTMLTextAreaElement>('textarea[data-slot="B"]')!;
    taA.value = sampleA;
    taB.value = sampleB;
    root.querySelector<HTMLButtonElement>('button[data-action="load"][data-slot="A"]')!.click();
    root.querySelector<HTMLButtonElement>('button[data-action="load"][data-slot="B"]')!.click();

    // 登记 r1/Q4（A=11，B=11（改））
    root.querySelector<HTMLElement>('td[data-anchor-row="r1"][data-anchor-col="Q4"]')!.click();
    (root.querySelector('#btn-add-errata') as HTMLButtonElement).click();
    expect(root.querySelectorAll('#errata-host tbody tr').length).toBe(1);

    // 换稿到 B 核对再回 A
    root.querySelector<HTMLButtonElement>('button[data-action="switch"][data-slot="B"]')!.click();
    expect(root.querySelector('#r-slot')!.textContent).toContain('稿件 B');
    root.querySelector<HTMLButtonElement>('button[data-action="switch"][data-slot="A"]')!.click();

    // 整批应用
    (root.querySelector('#btn-apply-errata') as HTMLButtonElement).click();
    expect(root.querySelector('#notice')!.textContent).toContain('勘误已应用');
    const exported = (root.querySelector('#corrected-json') as HTMLTextAreaElement).value;
    const parsed = JSON.parse(exported) as { name: string };
    expect(parsed.name).toContain('勘误版');

    // 导出 JSON 可再次载入，且更正值已落盘
    taA.value = exported;
    root.querySelector<HTMLButtonElement>('button[data-action="load"][data-slot="A"]')!.click();
    expect(root.querySelector('.slot-card[data-slot-card="A"] .slot-status')!.textContent).toContain('已载入');
    expect(root.querySelector('td[data-anchor-row="r1"][data-anchor-col="Q4"]')!.textContent).toContain(
      '11（改）',
    );
  });
});
