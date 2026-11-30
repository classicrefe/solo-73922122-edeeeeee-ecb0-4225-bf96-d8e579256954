import { parseDraft } from './parse';
import type {
  ApplyErrataResult,
  CellValue,
  DataCell,
  ErrataEntry,
  ErrataRejection,
  Layout,
  RawDataCell,
  RawDraft,
  RawHeaderCell,
} from './types';

/** 两个 JSON 值是否一致（Object.is：严格区分类型，1 与 "1"、null 与 "" 都不相同） */
function sameValue(a: CellValue, b: CellValue): boolean {
  return Object.is(a, b);
}

/** 从当前 A 稿的规整布局还原每个单格的原始 JSON 值（字段缺省已归一为 null） */
function buildValueGrid(layout: Layout): CellValue[][] {
  const grid: CellValue[][] = Array.from({ length: layout.rowCount }, () =>
    Array.from({ length: layout.colCount }, () => null),
  );
  for (const cell of layout.cells) {
    for (const p of cell.covers) {
      grid[p.rowIndex][p.colIndex] = cell.rawValue;
    }
  }
  return grid;
}

interface Rect {
  r0: number;
  c0: number;
  r1: number; // 不含
  c1: number; // 不含
}

function rectArea(rect: Rect): number {
  return (rect.r1 - rect.r0) * (rect.c1 - rect.c0);
}

/**
 * 把一块（通常是原合并格覆盖的）区域按同值切成数量最少的同值矩形。
 * 区域规模受“宽/高不超过 4”限制，最多 16 格，直接穷举所有合法同值矩形取最优。
 * 矩形数相同时取覆盖面积序列字典序更靠前（先大后大）的方案，保证结果确定。
 */
function partitionRegion(
  region: Rect,
  grid: CellValue[][],
  occupied: boolean[][],
): Rect[] {
  const { r0, c0, r1, c1 } = region;

  const firstFree = (): { r: number; c: number } | null => {
    for (let r = r0; r < r1; r += 1) {
      for (let c = c0; c < c1; c += 1) {
        if (!occupied[r][c]) return { r, c };
      }
    }
    return null;
  };

  const rectsFrom = (r: number, c: number): Rect[] => {
    const value = grid[r][c];
    const out: Rect[] = [];
    // 先大后小，利于尽快找到少矩形方案
    for (let rr = r1; rr > r; rr -= 1) {
      for (let cc = c1; cc > c; cc -= 1) {
        let uniform = true;
        for (let r2 = r; r2 < rr && uniform; r2 += 1) {
          for (let c2 = c; c2 < cc; c2 += 1) {
            if (occupied[r2][c2] || !sameValue(grid[r2][c2], value)) {
              uniform = false;
              break;
            }
          }
        }
        if (uniform) out.push({ r0: r, c0: c, r1: rr, c1: cc });
      }
    }
    return out;
  };

  const best: Rect[] = [];
  let bestScore = Number.POSITIVE_INFINITY;
  const current: Rect[] = [];

  const score = (rects: Rect[]): number[] =>
    rects
      .map(rectArea)
      .sort((a, b) => b - a)
      .concat([0]);

  const better = (candidate: Rect[]): boolean => {
    if (candidate.length !== best.length) return candidate.length < best.length;
    const a = score(candidate);
    const b = score(best);
    for (let i = 0; i < a.length; i += 1) {
      if (a[i] !== b[i]) return a[i] > b[i];
    }
    return false;
  };

  const dfs = (): void => {
    const free = firstFree();
    if (!free) {
      if (best.length === 0 || better(current)) {
        best.length = 0;
        best.push(...current.map((x) => ({ ...x })));
        bestScore = best.length;
      }
      return;
    }
    if (current.length >= bestScore) return; // 剪枝：已不可能更少
    for (const rect of rectsFrom(free.r, free.c)) {
      for (let r = rect.r0; r < rect.r1; r += 1) {
        for (let c = rect.c0; c < rect.c1; c += 1) occupied[r][c] = true;
      }
      current.push(rect);
      dfs();
      current.pop();
      for (let r = rect.r0; r < rect.r1; r += 1) {
        for (let c = rect.c0; c < rect.c1; c += 1) occupied[r][c] = false;
      }
    }
  };

  dfs();
  return best;
}

function entryKey(e: ErrataEntry): string {
  return `${e.rowId}\u0000${e.colId}`;
}

/**
 * 按两份“当前已载入”的稿复核清单并应用勘误。
 *
 * 复核（任一不过即整批退回，A 稿原样保留）：
 * 1. 每个所选位置在当前 A、B 稿中都必须仍存在；
 * 2. 清单记录的原值必须仍等于当前 A 稿该位置的原始值；
 * 3. 清单记录的更正值必须仍等于当前 B 稿该位置的原始值；
 * 4. 待拆原合并格宽或高超过 4 即退回。
 *
 * 通过后：只改所选单格的值（保留 JSON 值类型，缺省按 null），其余单格不动；
 * 对改后含不同值的原合并格做最少数量的同值矩形拆分；行列顺序与未选位置的改动照常保留。
 */
export function applyErrata(
  layoutA: Layout,
  rawA: RawDraft,
  layoutB: Layout,
  entries: ErrataEntry[],
): ApplyErrataResult {
  const rejections: ErrataRejection[] = [];
  const reject = (e: ErrataEntry, reason: string): void => {
    rejections.push({ rowId: e.rowId, colId: e.colId, reason });
  };

  const rowIndexA = new Map(layoutA.rowIds.map((id, i) => [id, i]));
  const colIndexA = new Map(layoutA.colIds.map((id, i) => [id, i]));
  const rowIndexB = new Map(layoutB.rowIds.map((id, i) => [id, i]));
  const colIndexB = new Map(layoutB.colIds.map((id, i) => [id, i]));

  // ---- 1. 双稿复核 ----------------------------------------------------------
  const seen = new Set<string>();
  for (const e of entries) {
    const key = entryKey(e);
    if (seen.has(key)) {
      reject(e, '清单中该位置重复出现');
      continue;
    }
    seen.add(key);

    const ra = rowIndexA.get(e.rowId);
    const ca = colIndexA.get(e.colId);
    if (ra === undefined || ca === undefined) {
      reject(e, `当前 A 稿已缺失该位置（行 ${e.rowId} / 列 ${e.colId}）`);
      continue;
    }
    if (!rowIndexB.has(e.rowId) || !colIndexB.has(e.colId)) {
      reject(e, `当前 B 稿已缺失该位置（行 ${e.rowId} / 列 ${e.colId}）`);
      continue;
    }
    const cellA = layoutA.cellAt[ra][ca];
    const cellB = layoutB.cellAt[rowIndexB.get(e.rowId)!][colIndexB.get(e.colId)!];
    if (!sameValue(cellA.rawValue, e.oldValue)) {
      reject(
        e,
        `清单原值（${formatValue(e.oldValue)}）与当前 A 稿实际值（${formatValue(cellA.rawValue)}）不一致`,
      );
    }
    if (!sameValue(cellB.rawValue, e.newValue)) {
      reject(
        e,
        `清单更正值（${formatValue(e.newValue)}）与当前 B 稿实际值（${formatValue(cellB.rawValue)}）不一致`,
      );
    }
  }
  if (rejections.length > 0) return { ok: false, rejections };

  // ---- 2. 构建改后单格值网格（只覆盖所选位置） ------------------------------
  const grid = buildValueGrid(layoutA);
  for (const e of entries) {
    grid[rowIndexA.get(e.rowId)!][colIndexA.get(e.colId)!] = e.newValue;
  }

  // ---- 3. 拆分预检：改后含不同值的原合并格，其宽/高不得超过 4 ----------------
  const splitAnchors = new Map<string, DataCell>();
  for (const e of entries) {
    const ra = rowIndexA.get(e.rowId)!;
    const ca = colIndexA.get(e.colId)!;
    const owner = layoutA.cellAt[ra][ca];
    if (owner.width <= 1 && owner.height <= 1) continue;
    // 改后该矩形内出现与原合并值不同的单格才需要拆；同值条目不触发拆分
    const changed = owner.covers.some((p) => !sameValue(grid[p.rowIndex][p.colIndex], owner.rawValue));
    if (changed) splitAnchors.set(`${owner.rowId}\u0000${owner.colId}`, owner);
  }
  for (const cell of splitAnchors.values()) {
    if (cell.width > 4 || cell.height > 4) {
      rejections.push({
        rowId: cell.rowId,
        colId: cell.colId,
        reason: `待拆合并格尺寸 ${cell.width}×${cell.height} 超过 4，整批退回`,
      });
    }
  }
  if (rejections.length > 0) return { ok: false, rejections };

  // ---- 4. 重新生成数据格：未受影响的原格保留，受影响的区域做最少矩形拆分 ------
  const occupied: boolean[][] = Array.from({ length: layoutA.rowCount }, () =>
    Array.from({ length: layoutA.colCount }, () => false),
  );
  const outCells: RawDataCell[] = [];

  const emitCell = (rect: Rect): void => {
    const cell: RawDataCell = {
      rowId: layoutA.rowIds[rect.r0],
      colId: layoutA.colIds[rect.c0],
      value: grid[rect.r0][rect.c0],
    };
    const width = rect.c1 - rect.c0;
    const height = rect.r1 - rect.r0;
    if (width > 1) cell.width = width;
    if (height > 1) cell.height = height;
    outCells.push(cell);
    for (let r = rect.r0; r < rect.r1; r += 1) {
      for (let c = rect.c0; c < rect.c1; c += 1) occupied[r][c] = true;
    }
  };

  for (const original of layoutA.cells) {
    const p0 = original.covers[0];
    if (occupied[p0.rowIndex][p0.colIndex]) continue; // 已被前面的拆分矩形覆盖
    const region: Rect = {
      r0: p0.rowIndex,
      c0: p0.colIndex,
      r1: p0.rowIndex + original.height,
      c1: p0.colIndex + original.width,
    };
    if (!splitAnchors.has(`${original.rowId}\u0000${original.colId}`)) {
      // 未选位置所在的格：原样保留（含仍同值的合并格）
      emitCell(region);
      continue;
    }
    const rects = partitionRegion(region, grid, occupied);
    for (const rect of rects) emitCell(rect);
  }

  // ---- 5. 组装更正稿并完整重解析校验（空洞/重叠/越界等一律拦在导出前） --------
  const corrected: RawDraft = {
    name: `${rawA.name ?? layoutA.name}（勘误版）`,
    rowCount: layoutA.rowCount,
    colCount: layoutA.colCount,
    rowIds: [...layoutA.rowIds],
    colIds: [...layoutA.colIds],
    columnHeaders: exportHeaders(rawA.columnHeaders),
    rowHeaders: exportHeaders(rawA.rowHeaders),
    cells: outCells,
  };

  const reparsed = parseDraft(corrected);
  if (!reparsed.ok) {
    return {
      ok: false,
      rejections: reparsed.errors.map((message) => ({
        rowId: '-',
        colId: '-',
        reason: `更正稿自检失败：${message}`,
      })),
    };
  }

  // 再核对：重解析出的每个单格值必须等于改后网格
  for (let r = 0; r < layoutA.rowCount; r += 1) {
    for (let c = 0; c < layoutA.colCount; c += 1) {
      if (!sameValue(reparsed.layout.cellAt[r][c].rawValue, grid[r][c])) {
        return {
          ok: false,
          rejections: [
            {
              rowId: layoutA.rowIds[r],
              colId: layoutA.colIds[c],
              reason: '更正稿自检失败：重解析值与改后网格不一致',
            },
          ],
        };
      }
    }
  }

  return {
    ok: true,
    corrected,
    layout: reparsed.layout,
    source: JSON.stringify(corrected, null, 2),
    splitCells: [...splitAnchors.values()].map((c) => ({ rowId: c.rowId, colId: c.colId })),
  };
}

/** 表头按原始字段顺序导出，补齐解析时的默认值，保证可再次载入且布局不变 */
function exportHeaders(list: RawHeaderCell[] | undefined): RawHeaderCell[] {
  if (!list) return [];
  return list.map((h) => {
    const out: RawHeaderCell = {
      ...(h.id !== undefined ? { id: h.id } : {}),
      ...(h.text !== undefined ? { text: h.text } : {}),
      layer: h.layer,
      start: h.start,
    };
    if (h.span !== undefined) out.span = h.span;
    if (h.layerSpan !== undefined) out.layerSpan = h.layerSpan;
    return out;
  });
}

/** 清单/提示里展示一个 JSON 值（null 显示为“（空）”，字符串加引号以暴露类型） */
export function formatValue(v: CellValue): string {
  if (v === null) return 'null（空）';
  if (typeof v === 'string') return JSON.stringify(v);
  return String(v);
}

/** 在已载入的布局上取某单格原始值；位置不存在返回 null 与 false */
export function valueAt(layout: Layout, rowId: string, colId: string): { value: CellValue; found: boolean } {
  const r = layout.rowIds.indexOf(rowId);
  const c = layout.colIds.indexOf(colId);
  if (r < 0 || c < 0) return { value: null, found: false };
  return { value: layout.cellAt[r][c].rawValue, found: true };
}
