import './style.css';
import { formatValue } from './errata';
import {
  addErrataEntry,
  applyErrataBatch,
  clearErrata,
  currentReading,
  initialState,
  loadDraft,
  moveLanding,
  removeErrataEntry,
  setLanding,
  switchSlot,
} from './store';
import type { ApplyErrataResult, HeaderCell, ProofState, SlotId } from './types';

const SLOT_IDS: SlotId[] = ['A', 'B'];

/** 稿件 JSON 是不可信输入，拼入 innerHTML 前统一转义 */
function escapeHtml(v: string): string {
  return v
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export interface MountedApp {
  dispose: () => void;
}

const mountedRoots = new WeakSet<HTMLElement>();

export function mount(root: HTMLElement): MountedApp {
  // 同一 root 只挂载一次，避免监听器叠加导致旧闭包操作已脱离文档的节点
  if (mountedRoots.has(root)) {
    return { dispose: () => undefined };
  }
  mountedRoots.add(root);
  let state: ProofState = initialState();

  root.innerHTML = `
    <header class="app-header">
      <h1>资料表双稿校样页</h1>
      <p>粘贴两份 JSON 排版稿；数据区用方向键跨越合并矩形导航，落点按合并前单格编号记录，换稿按行列稳定编号续读。</p>
    </header>
    <main>
      <section class="panel">
        <h2>稿件</h2>
        <div class="slot-grid" id="slot-grid"></div>
      </section>

      <section class="panel" id="notice-panel" hidden>
        <div class="notice" id="notice" role="status"></div>
      </section>

      <section class="panel" id="errata-panel">
        <h2>勘误清单</h2>
        <p class="hint">
          在 A 稿数据格上定位落点（合并格可落在任意成员单格），点“把当前落点加入清单”；
          更正值自动取自 B 稿同编号单格。应用时按两份<b>当前已载入</b>的稿复核：
          位置缺失或原值/更正值有变即逐项指出并整批退回，A 稿保留不改。
        </p>
        <div class="btn-row">
          <button type="button" id="btn-add-errata" disabled>把当前落点加入清单（取 B 稿值）</button>
          <button type="button" class="secondary" id="btn-apply-errata" disabled>复核并整批应用勘误</button>
          <button type="button" class="secondary" id="btn-clear-errata" disabled>清空清单</button>
        </div>
        <div class="table-scroll" id="errata-host" style="margin-top:10px"></div>
        <div id="errata-rejections" class="rejections" hidden></div>
        <div id="export-block" hidden style="margin-top:12px">
          <div class="slot-title">
            <strong>更正版 A 稿 JSON（可复制后再次载入）</strong>
            <button type="button" class="secondary" id="btn-copy-json">复制 JSON</button>
          </div>
          <textarea id="corrected-json" class="json-input" readonly aria-label="更正版 A 稿 JSON"></textarea>
        </div>
      </section>

      <section class="panel reading-panel">
        <h2>当前落点与读屏文案</h2>
        <dl>
          <dt>当前稿件</dt><dd id="r-slot">—</dd>
          <dt>落点编号</dt><dd id="r-landing">—</dd>
          <dt>行表头（外→内）</dt><dd id="r-rowh">—</dd>
          <dt>列表头（外→内）</dt><dd id="r-colh">—</dd>
          <dt>格值</dt><dd id="r-value">—</dd>
          <dt>读屏文案</dt><dd class="sr-text" id="r-text">—</dd>
        </dl>
      </section>

      <section class="panel">
        <h2>数据表</h2>
        <div class="nav-row">
          <button type="button" data-dir="up" class="secondary" disabled>↑</button>
          <button type="button" data-dir="left" class="secondary" disabled>←</button>
          <button type="button" data-dir="right" class="secondary" disabled>→</button>
          <button type="button" data-dir="down" class="secondary" disabled>↓</button>
          <span class="hint">或在数据格上聚焦后使用方向键；合并格一次跳到格外侧第一格。</span>
        </div>
        <div class="table-scroll" id="table-host" style="margin-top:10px"></div>
      </section>
    </main>
    <div id="live-announce" class="visually-hidden" aria-live="polite" aria-atomic="true"></div>
    <div id="live-alert" class="visually-hidden" aria-live="assertive" aria-atomic="true"></div>
  `;

  const slotGrid = root.querySelector<HTMLDivElement>('#slot-grid')!;
  const noticePanel = root.querySelector<HTMLElement>('#notice-panel')!;
  const noticeEl = root.querySelector<HTMLDivElement>('#notice')!;
  const tableHost = root.querySelector<HTMLDivElement>('#table-host')!;
  const liveAnnounce = root.querySelector<HTMLDivElement>('#live-announce')!;
  const liveAlert = root.querySelector<HTMLDivElement>('#live-alert')!;
  const rSlot = root.querySelector<HTMLElement>('#r-slot')!;
  const rLanding = root.querySelector<HTMLElement>('#r-landing')!;
  const rRowh = root.querySelector<HTMLElement>('#r-rowh')!;
  const rColh = root.querySelector<HTMLElement>('#r-colh')!;
  const rValue = root.querySelector<HTMLElement>('#r-value')!;
  const rText = root.querySelector<HTMLElement>('#r-text')!;
  const btnAddErrata = root.querySelector<HTMLButtonElement>('#btn-add-errata')!;
  const btnApplyErrata = root.querySelector<HTMLButtonElement>('#btn-apply-errata')!;
  const btnClearErrata = root.querySelector<HTMLButtonElement>('#btn-clear-errata')!;
  const errataHost = root.querySelector<HTMLDivElement>('#errata-host')!;
  const errataRejections = root.querySelector<HTMLDivElement>('#errata-rejections')!;
  const exportBlock = root.querySelector<HTMLElement>('#export-block')!;
  const correctedJson = root.querySelector<HTMLTextAreaElement>('#corrected-json')!;
  const btnCopyJson = root.querySelector<HTMLButtonElement>('#btn-copy-json')!;;

  function renderSlots(): void {
    for (const id of SLOT_IDS) {
      const slot = state.slots[id];
      let card = slotGrid.querySelector<HTMLDivElement>(`.slot-card[data-slot-card="${id}"]`);
      if (!card) {
        card = document.createElement('div');
        card.className = 'slot-card';
        card.dataset.slotCard = id;
        card.innerHTML = `
          <div class="slot-title">
            <span>稿件 ${id}</span>
            <span class="badge" hidden>当前校样</span>
          </div>
          <textarea class="json-input" data-slot="${id}" aria-label="稿件 ${id} 的 JSON 排版稿"
            placeholder='{"rowCount":...,"colCount":...,"rowIds":[...],"colIds":[...], ...}'></textarea>
          <div class="btn-row">
            <button type="button" data-action="load" data-slot="${id}">载入 / 替换稿件 ${id}</button>
            <button type="button" class="secondary" data-action="switch" data-slot="${id}">切到稿件 ${id} 续读</button>
          </div>
          <div class="slot-status"></div>
        `;
        slotGrid.appendChild(card);
      }
      card.classList.toggle('active-slot', state.active === id);
      card.querySelector<HTMLElement>('.badge')!.hidden = state.active !== id;
      // textarea 内容完全由用户控制，重渲染时绝不回写，避免粘贴内容被清掉
      const switchBtn = card.querySelector<HTMLButtonElement>('button[data-action="switch"]')!;
      switchBtn.disabled = !slot.layout;
      const status = card.querySelector<HTMLDivElement>('.slot-status')!;
      status.className = `slot-status ${slot.error ? 'err' : slot.layout ? 'ok' : ''}`;
      status.textContent = slot.error
        ? `✖ ${slot.error}`
        : slot.layout
          ? `✔ 已载入：${slot.layout.name}（${slot.layout.rowCount} 行 × ${slot.layout.colCount} 列）`
          : '尚未载入';
    }
  }

  function headerText(list: HeaderCell[]): string {
    if (list.length === 0) return '—';
    return list.map((c) => (c.text === '' ? '（空白表头）' : c.text)).join(' → ');
  }

  function renderReading(): void {
    const reading = currentReading(state);
    if (!state.active || !state.landing || !reading) {
      rSlot.textContent = '—';
      rLanding.textContent = '—';
      rRowh.textContent = '—';
      rColh.textContent = '—';
      rValue.textContent = '—';
      rText.textContent = '—';
      return;
    }
    rSlot.textContent = `稿件 ${state.active}（${state.slots[state.active].layout!.name}）`;
    rLanding.textContent = `行 ${state.landing.rowId}，列 ${state.landing.colId}（合并前单格）`;
    rRowh.textContent = headerText(reading.rowHeaderPath);
    rColh.textContent = headerText(reading.colHeaderPath);
    rValue.textContent = reading.value;
    rText.textContent = reading.announcement;
    liveAnnounce.textContent = reading.announcement;
  }

  function renderNotice(): void {
    if (!state.notice) {
      noticePanel.hidden = true;
      noticeEl.textContent = '';
      liveAlert.textContent = '';
      return;
    }
    noticePanel.hidden = false;
    const isError = /未更新|拒绝|无法切换|退回|无法|没有可|为空/.test(state.notice);
    noticeEl.className = `notice ${isError ? 'error' : 'info'}`;
    noticeEl.textContent = state.notice;
    if (isError) liveAlert.textContent = state.notice;
  }

  let lastRejections: ApplyErrataResult | null = null;

  function renderErrata(): void {
    const bothLoaded = !!(state.slots.A.layout && state.slots.B.layout);
    btnAddErrata.disabled = !(bothLoaded && state.active === 'A' && state.landing);
    btnApplyErrata.disabled = !(bothLoaded && state.errata.length > 0);
    btnClearErrata.disabled = state.errata.length === 0 && state.correctedSource === null;

    if (state.errata.length === 0) {
      errataHost.innerHTML = '<p class="hint">清单为空：先在 A 稿上选落点，再加入清单。</p>';
    } else {
      const table = document.createElement('table');
      table.className = 'proof errata-table';
      table.setAttribute('role', 'table');
      const thead = document.createElement('thead');
      thead.innerHTML =
        '<tr><th scope="col">行编号</th><th scope="col">列编号</th><th scope="col">改前（A 原值）</th><th scope="col">改后（B 更正值）</th><th scope="col">操作</th></tr>';
      table.appendChild(thead);
      const tbody = document.createElement('tbody');
      state.errata.forEach((e) => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td>${escapeHtml(e.rowId)}</td>
          <td>${escapeHtml(e.colId)}</td>
          <td class="cell-old">${escapeHtml(formatValue(e.oldValue))}</td>
          <td class="cell-new">${escapeHtml(formatValue(e.newValue))}</td>
          <td></td>`;
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'secondary';
        del.textContent = '移除';
        del.dataset.action = 'remove-errata';
        del.dataset.rowId = e.rowId;
        del.dataset.colId = e.colId;
        tr.lastElementChild!.appendChild(del);
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      errataHost.innerHTML = '';
      errataHost.appendChild(table);
    }

    if (lastRejections && !lastRejections.ok) {
      errataRejections.hidden = false;
      errataRejections.innerHTML =
        `<div class="rej-title">整批退回，当前 A 稿保留未改，共 ${lastRejections.rejections.length} 处：</div>` +
        '<ul>' +
        lastRejections.rejections
          .map((x) => `<li>行 ${escapeHtml(x.rowId)}，列 ${escapeHtml(x.colId)}：${escapeHtml(x.reason)}</li>`)
          .join('') +
        '</ul>';
    } else {
      errataRejections.hidden = true;
      errataRejections.innerHTML = '';
    }

    if (state.correctedSource) {
      exportBlock.hidden = false;
      correctedJson.value = state.correctedSource;
    } else {
      exportBlock.hidden = true;
      correctedJson.value = '';
    }
  }

  function renderTable(): void {
    const navButtons = root.querySelectorAll<HTMLButtonElement>('.nav-row button[data-dir]');
    const activeLayout = state.active ? state.slots[state.active].layout : null;
    navButtons.forEach((b) => {
      b.disabled = !activeLayout;
    });
    if (!activeLayout || !state.landing) {
      tableHost.innerHTML = '<p class="hint">请先载入一份有效稿件。</p>';
      return;
    }
    const layout = activeLayout;
    const landingRow = layout.rowIds.indexOf(state.landing.rowId);
    const landingCol = layout.colIds.indexOf(state.landing.colId);
    const errataKeys = new Set(state.errata.map((e) => `${e.rowId}\u0000${e.colId}`));

    const table = document.createElement('table');
    table.className = 'proof';
    table.setAttribute('role', 'table');
    table.setAttribute('aria-rowcount', String(layout.rowCount + 2));
    table.setAttribute('aria-colcount', String(layout.colCount + 2));

    // 两层列头（colSpan/layerSpan 转 rowSpan）
    const thead = document.createElement('thead');
    for (let layer = 0; layer < 2; layer += 1) {
      const tr = document.createElement('tr');
      if (layer === 0) {
        const corner = document.createElement('th');
        corner.className = 'corner';
        corner.rowSpan = 2;
        corner.colSpan = 2;
        corner.scope = 'col';
        corner.textContent = '行表头 ＼ 列表头';
        tr.appendChild(corner);
      }
      for (let c = 0; c < layout.colCount; c += 1) {
        const cell = layout.columnHeaderGrid[layer][c];
        // 只在矩形左上角输出一次
        if (!cell || cell.layer !== layer || cell.start !== c) continue;
        const th = document.createElement('th');
        th.scope = 'col';
        th.colSpan = cell.span;
        th.rowSpan = cell.layerSpan;
        th.textContent = cell.text === '' ? '（空）' : cell.text;
        tr.appendChild(th);
      }
      thead.appendChild(tr);
    }
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (let r = 0; r < layout.rowCount; r += 1) {
      const tr = document.createElement('tr');
      for (let layer = 0; layer < 2; layer += 1) {
        const cell = layout.rowHeaderGrid[layer][r];
        if (!cell || cell.layer !== layer || cell.start !== r) continue;
        const th = document.createElement('th');
        th.className = 'row-header';
        th.scope = 'row';
        th.rowSpan = cell.span;
        th.colSpan = cell.layerSpan;
        th.textContent = cell.text === '' ? '（空）' : cell.text;
        tr.appendChild(th);
      }
      for (let c = 0; c < layout.colCount; c += 1) {
        const cell = layout.cellAt[r][c];
        if (!cell || cell.rowId !== layout.rowIds[r] || cell.colId !== layout.colIds[c]) continue;
        const td = document.createElement('td');
        td.className = 'cell';
        td.rowSpan = cell.height;
        td.colSpan = cell.width;
        const isLanding = cell.covers.some((p) => p.rowIndex === landingRow && p.colIndex === landingCol);
        // 落点可能位于合并矩形的非锚定单格：焦点跟随实际落点所在的渲染格
        td.tabIndex = isLanding ? 0 : -1;
        td.dataset.rowId = cell.rowId;
        td.dataset.colId = cell.colId;
        td.dataset.anchorRow = layout.rowIds[r];
        td.dataset.anchorCol = layout.colIds[c];
        if (isLanding) td.classList.add('landing');
        if (cell.covers.some((p) => errataKeys.has(`${layout.rowIds[p.rowIndex]}\u0000${layout.colIds[p.colIndex]}`))) {
          td.classList.add('errata-marked');
        }
        td.setAttribute('role', 'gridcell');
        td.setAttribute(
          'aria-label',
          `${layout.rowIds[r]} 行 ${layout.colIds[c]} 列${cell.value === '' ? '，空值' : `，${cell.value}`}`,
        );
        if (isLanding) td.setAttribute('aria-selected', 'true');
        td.textContent = cell.value === '' ? '（空）' : cell.value;
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    tableHost.innerHTML = '';
    tableHost.appendChild(table);
  }

  function render(): void {
    renderSlots();
    renderReading();
    renderNotice();
    renderErrata();
    renderTable();
  }

  function onActionClick(ev: MouseEvent): void {
    if (!root.isConnected) return; // 已卸载/被替换的旧实例不再响应
    const target = (ev.target as HTMLElement).closest<HTMLElement>('[data-action], [data-dir]');
    if (!target) return;
    if (target.dataset.dir) {
      state = moveLanding(state, target.dataset.dir as Parameters<typeof moveLanding>[1]);
      render();
      focusLandingCell();
      return;
    }
    const slotId = target.dataset.slot as SlotId;
    if (target.dataset.action === 'load') {
      const ta = slotGrid.querySelector<HTMLTextAreaElement>(`textarea[data-slot="${slotId}"]`);
      state = loadDraft(state, slotId, ta?.value ?? '');
      lastRejections = null;
      render();
      focusLandingCell();
    } else if (target.dataset.action === 'switch') {
      state = switchSlot(state, slotId);
      render();
      focusLandingCell();
    } else if (target.dataset.action === 'remove-errata') {
      state = removeErrataEntry(state, target.dataset.rowId!, target.dataset.colId!);
      lastRejections = null;
      render();
    }
  }

  function onErrataClick(ev: MouseEvent): void {
    if (!root.isConnected) return;
    const btn = (ev.target as HTMLElement).closest?.('button') as HTMLButtonElement | null;
    if (!btn) return;
    if (btn === btnAddErrata) {
      if (!state.landing) return;
      state = addErrataEntry(state, { ...state.landing });
      lastRejections = null;
      render();
    } else if (btn === btnApplyErrata) {
      const out = applyErrataBatch(state);
      state = out.state;
      lastRejections = out.result;
      render();
      focusLandingCell();
    } else if (btn === btnClearErrata) {
      state = clearErrata(state);
      lastRejections = null;
      render();
    } else if (btn === btnCopyJson) {
      correctedJson.select();
      try {
        navigator.clipboard?.writeText(correctedJson.value);
        btn.textContent = '已复制';
        window.setTimeout(() => {
          btn.textContent = '复制 JSON';
        }, 1200);
      } catch {
        // 剪贴板不可用时保持文本框可手动全选复制
      }
    }
  }

  function onKeydown(ev: KeyboardEvent): void {
    if (!root.isConnected) return;
    const td = (ev.target as HTMLElement).closest?.('td.cell') as HTMLElement | null;
    if (!td || !state.active) return;
    const map: Record<string, Parameters<typeof moveLanding>[1]> = {
      ArrowUp: 'up',
      ArrowDown: 'down',
      ArrowLeft: 'left',
      ArrowRight: 'right',
    };
    const dir = map[ev.key];
    if (!dir) return;
    ev.preventDefault();
    state = moveLanding(state, dir);
    render();
    focusLandingCell();
  }

  function onCellClick(ev: MouseEvent): void {
    if (!root.isConnected) return;
    const td = (ev.target as HTMLElement).closest?.('td.cell') as HTMLElement | null;
    if (!td || !state.active || !state.landing) return;
    state = setLanding(state, { rowId: td.dataset.anchorRow!, colId: td.dataset.anchorCol! });
    render();
    focusLandingCell();
  }

  function focusLandingCell(): void {
    // 同步聚焦：表格刚在同一轮渲染完；rAF 延迟会与后续用户/测试输入产生时序错位
    tableHost.querySelector<HTMLElement>('td.cell.landing')?.focus();
  }

  root.addEventListener('click', onActionClick);
  root.addEventListener('keydown', onKeydown);
  root.addEventListener('click', onCellClick);
  root.addEventListener('click', onErrataClick);

  render();

  return {
    dispose: () => {
      root.removeEventListener('click', onActionClick);
      root.removeEventListener('keydown', onKeydown);
      root.removeEventListener('click', onCellClick);
      root.removeEventListener('click', onErrataClick);
      mountedRoots.delete(root);
    },
  };
}
