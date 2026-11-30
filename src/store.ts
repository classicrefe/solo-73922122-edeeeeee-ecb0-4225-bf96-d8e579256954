import { firstLanding, isValidLanding, move, readAt } from './navigate';
import { parseDraft } from './parse';
import type { Direction, Landing, ProofState, Reading, SlotId } from './types';

export function initialState(): ProofState {
  return {
    slots: {
      A: { id: 'A', source: '', layout: null, error: null },
      B: { id: 'B', source: '', layout: null, error: null },
    },
    active: null,
    landing: null,
    announcement: null,
    notice: null,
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
  slot.error = null;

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
