import { applyErrata, valueAt } from './errata';
import { firstLanding, isValidLanding, move, readAt } from './navigate';
import { parseDraft } from './parse';
import type {
  ApplyErrataResult,
  CellValue,
  Direction,
  ErrataEntry,
  Landing,
  ProofState,
  Reading,
  SlotId,
} from './types';

export function initialState(): ProofState {
  return {
    slots: {
      A: { id: 'A', source: '', layout: null, error: null, raw: null },
      B: { id: 'B', source: '', layout: null, error: null, raw: null },
    },
    active: null,
    landing: null,
    announcement: null,
    notice: null,
    errata: [],
    correctedSource: null,
  };
}

function announce(state: ProofState, layout = state.slots[state.active!].layout!, landing = state.landing!): void {
  const reading: Reading | null = readAt(layout, landing);
  state.announcement = reading ? reading.announcement : null;
}

/**
 * 载入或替换某个槽位的稿件。
 * - JSON/结构不合法：该槽保留旧稿，记录失败原因；当前稿与落点不变。
 * - 首次成功载入：落点取数据区首格。
 * - 替换当前活动稿：按落点的行/列稳定编号在新稿中续读；
 *   缺对应行或列则拒绝替换，留在原稿和原落点。
 * - 替换非活动稿：仅校验与存放，不改变当前落点。
 */
export function loadDraft(state: ProofState, slotId: SlotId, source: string): ProofState {
  const next: ProofState = structuredClone(state);
  const slot = next.slots[slotId];

  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch (e) {
    slot.error = `JSON 解析失败：${e instanceof Error ? e.message : String(e)}`;
    next.notice = `稿件 ${slotId} 未更新：${slot.error}`;
    return next;
  }

  const result = parseDraft(parsed);
  if (!result.ok) {
    slot.error = result.errors.join('；');
    next.notice = `稿件 ${slotId} 未更新：${slot.error}`;
    return next;
  }

  const newLayout = result.layout;
  const hadLayout = slot.layout !== null;
  const isActive = next.active === slotId;

  if (hadLayout && isActive && next.landing) {
    const previous: Landing = next.landing;
    if (!isValidLanding(newLayout, previous)) {
      const missingRow = !newLayout.rowIds.includes(previous.rowId);
      const missingCol = !newLayout.colIds.includes(previous.colId);
      const reasons: string[] = [];
      if (missingRow) reasons.push(`新稿缺少行编号 ${previous.rowId}`);
      if (missingCol) reasons.push(`新稿缺少列编号 ${previous.colId}`);
      slot.error = reasons.join('；');
      next.notice = `稿件 ${slotId} 替换被拒绝，仍读原稿原落点：${slot.error}`;
      return next;
    }
  }

  slot.source = source;
  slot.layout = newLayout;
  slot.raw = parsed as ProofState['slots'][SlotId]['raw'];
  slot.error = null;

  // A 稿被成功替换后，旧清单与旧更正稿均针对旧 A，作废；B 稿替换不影响清单（应用时再复核）
  if (slotId === 'A' && hadLayout) {
    next.errata = [];
    next.correctedSource = null;
  }

  if (!hadLayout) {
    if (next.active === null) {
      next.active = slotId;
      next.landing = firstLanding(newLayout);
      announce(next, newLayout, next.landing);
    }
    next.notice = `稿件 ${slotId} 已载入（${newLayout.name}）`;
    return next;
  }

  if (isActive && next.landing) {
    announce(next, newLayout, next.landing);
  }
  next.notice = `稿件 ${slotId} 已替换（${newLayout.name}）${
    isActive && next.landing ? `，已按编号 ${next.landing.rowId}/${next.landing.colId} 续读` : ''
  }`;
  return next;
}

/** 切换到另一槽位；按当前落点的稳定编号在目标稿中续读，缺编号则拒绝切换 */
export function switchSlot(state: ProofState, target: SlotId): ProofState {
  if (state.active === target) return state;
  const targetSlot = state.slots[target];
  if (!targetSlot.layout) {
    const next = structuredClone(state);
    next.notice = `稿件 ${target} 尚未成功载入，无法切换`;
    return next;
  }
  if (state.landing && !isValidLanding(targetSlot.layout, state.landing)) {
    const next = structuredClone(state);
    const missingRow = !targetSlot.layout.rowIds.includes(state.landing.rowId);
    const missingCol = !targetSlot.layout.colIds.includes(state.landing.colId);
    const reasons: string[] = [];
    if (missingRow) reasons.push(`目标稿缺少行编号 ${state.landing.rowId}`);
    if (missingCol) reasons.push(`目标稿缺少列编号 ${state.landing.colId}`);
    next.notice = `切换被拒绝，留在稿件 ${state.active} 原落点：${reasons.join('；')}`;
    return next;
  }

  const next = structuredClone(state);
  next.active = target;
  if (!next.landing) next.landing = firstLanding(targetSlot.layout);
  announce(next);
  next.notice = `已切换到稿件 ${target}（${targetSlot.layout.name}），按编号 ${next.landing!.rowId}/${next.landing!.colId} 续读`;
  return next;
}

/** 数据区方向键移动；返回新状态（含新朗读句）。边界不动时仍重述当前落点。 */
export function moveLanding(state: ProofState, direction: Direction): ProofState {
  if (!state.active || !state.landing) return state;
  const layout = state.slots[state.active].layout;
  if (!layout) return state;
  const next = structuredClone(state);
  next.landing = move(layout, next.landing!, direction);
  next.notice = null;
  announce(next);
  return next;
}

/** 点击数据格：把落点设为该合并格的锚定单格并重新朗读 */
export function setLanding(state: ProofState, landing: Landing): ProofState {
  if (!state.active || !state.slots[state.active].layout) return state;
  const layout = state.slots[state.active].layout!;
  if (!isValidLanding(layout, landing)) return state;
  const next = structuredClone(state);
  next.landing = { ...landing };
  next.notice = null;
  announce(next);
  return next;
}

export function currentReading(state: ProofState): Reading | null {
  if (!state.active || !state.landing) return null;
  const layout = state.slots[state.active].layout;
  return layout ? readAt(layout, state.landing) : null;
}

// ---- 勘误清单 ---------------------------------------------------------------

/**
 * 把当前落点（A 稿上的一个合并前单格）加入勘误清单，更正值取自 B 稿同编号单格。
 * 同一位置重复加入时刷新该条（改前/改后按当前两稿重取）。
 */
export function addErrataEntry(state: ProofState, landing: Landing): ProofState {
  const next = structuredClone(state);
  const layoutA = next.slots.A.layout;
  const layoutB = next.slots.B.layout;
  if (!layoutA || !layoutB) {
    next.notice = '需先载入 A、B 两份稿件才能登记勘误';
    return next;
  }
  const atA = valueAt(layoutA, landing.rowId, landing.colId);
  const atB = valueAt(layoutB, landing.rowId, landing.colId);
  if (!atA.found) {
    next.notice = `A 稿缺少位置 ${landing.rowId}/${landing.colId}，无法登记`;
    return next;
  }
  if (!atB.found) {
    next.notice = `B 稿缺少位置 ${landing.rowId}/${landing.colId}，无法登记（应用时也会因此退回）`;
    return next;
  }
  const entry: ErrataEntry = {
    rowId: landing.rowId,
    colId: landing.colId,
    oldValue: atA.value,
    newValue: atB.value,
  };
  const idx = next.errata.findIndex((e) => e.rowId === entry.rowId && e.colId === entry.colId);
  if (idx >= 0) next.errata[idx] = entry;
  else next.errata.push(entry);
  next.notice = null;
  return next;
}

/** 删除清单中的一条 */
export function removeErrataEntry(state: ProofState, rowId: string, colId: string): ProofState {
  const next = structuredClone(state);
  next.errata = next.errata.filter((e) => !(e.rowId === rowId && e.colId === colId));
  next.notice = null;
  return next;
}

/** 清空勘误清单与上次更正稿 */
export function clearErrata(state: ProofState): ProofState {
  const next = structuredClone(state);
  next.errata = [];
  next.correctedSource = null;
  next.notice = null;
  return next;
}

/**
 * 按两份已载入稿复核清单并整批应用。
 * - 任一位置缺失、原值/更正值漂移、待拆格宽/高超 4：逐项指出并整批退回，当前 A 稿原样保留。
 * - 通过：用更正版替换 A 槽（落点按行列编号续读），产出可再次载入的 JSON。
 */
export function applyErrataBatch(state: ProofState): { state: ProofState; result: ApplyErrataResult } {
  const layoutA = state.slots.A.layout;
  const layoutB = state.slots.B.layout;
  const rawA = state.slots.A.raw;
  if (!layoutA || !layoutB || !rawA) {
    const next = structuredClone(state);
    next.notice = '需先载入 A、B 两份稿件才能应用勘误';
    return {
      state: next,
      result: { ok: false, rejections: [{ rowId: '-', colId: '-', reason: next.notice }] },
    };
  }
  if (state.errata.length === 0) {
    const next = structuredClone(state);
    next.notice = '勘误清单为空，没有可应用的更正';
    return {
      state: next,
      result: { ok: false, rejections: [{ rowId: '-', colId: '-', reason: next.notice }] },
    };
  }

  const result = applyErrata(layoutA, rawA, layoutB, state.errata);
  if (!result.ok) {
    const next = structuredClone(state);
    next.notice = `勘误整批退回，当前 A 稿保留未改：共 ${result.rejections.length} 处问题`;
    return { state: next, result };
  }

  const next = structuredClone(state);
  next.slots.A.source = result.source;
  next.slots.A.layout = result.layout;
  next.slots.A.raw = result.corrected;
  next.slots.A.error = null;
  next.correctedSource = result.source;
  next.errata = [];
  // 当前活动稿可能是 B；若落点在更正后的 A 中仍有效则保持，否则回到首格
  if (next.active === 'A' && next.landing) {
    if (isValidLanding(result.layout, next.landing)) {
      announce(next, result.layout, next.landing);
    } else {
      next.landing = firstLanding(result.layout);
      announce(next, result.layout, next.landing);
    }
  }
  next.notice = `勘误已应用：A 稿已替换为更正版（${result.splitCells.length} 个合并格被拆开），可复制导出 JSON 再次载入`;
  return { state: next, result };
}

export type { CellValue };
