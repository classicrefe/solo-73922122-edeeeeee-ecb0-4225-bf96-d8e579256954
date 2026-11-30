import type { DataCell, Direction, HeaderCell, Landing, Layout, Reading } from './types';

export function indexOfRow(layout: Layout, rowId: string): number {
  return layout.rowIds.indexOf(rowId);
}

export function indexOfCol(layout: Layout, colId: string): number {
  return layout.colIds.indexOf(colId);
}

export function isValidLanding(layout: Layout, landing: Landing): boolean {
  return indexOfRow(layout, landing.rowId) >= 0 && indexOfCol(layout, landing.colId) >= 0;
}

/** 数据区首个单格，作为初始落点 */
export function firstLanding(layout: Layout): Landing {
  return { rowId: layout.rowIds[0], colId: layout.colIds[0] };
}

/**
 * 方向键导航。
 *
 * 落点按“合并前的单格”记录；按下方向键时沿落点所在行（左右）或列（上下）
 * 寻找当前所属合并矩形之外的第一格，再取该格内与落点同行/同列的单格为新落点。
 * 若当前格之外没有任何格（已到边界），落点不变。
 */
export function move(layout: Layout, landing: Landing, direction: Direction): Landing {
  const r = indexOfRow(layout, landing.rowId);
  const c = indexOfCol(layout, landing.colId);
  if (r < 0 || c < 0) return landing;

  const current: DataCell | undefined = layout.cellAt[r]?.[c];
  if (!current) return landing;

  if (direction === 'left' || direction === 'right') {
    const step = direction === 'left' ? -1 : 1;
    let cc = c + step;
    while (cc >= 0 && cc < layout.colCount) {
      const candidate = layout.cellAt[r]?.[cc];
      if (candidate && !current.covers.some((p) => p.rowIndex === r && p.colIndex === cc)) {
        return { rowId: landing.rowId, colId: layout.colIds[cc] };
      }
      cc += step;
    }
    return landing;
  }

  const step = direction === 'up' ? -1 : 1;
  let rr = r + step;
  while (rr >= 0 && rr < layout.rowCount) {
    const candidate = layout.cellAt[rr]?.[c];
    if (candidate && !current.covers.some((p) => p.rowIndex === rr && p.colIndex === c)) {
      return { rowId: layout.rowIds[rr], colId: landing.colId };
    }
    rr += step;
  }
  return landing;
}

/**
 * 读取某条轴上的表头路径：从外层（layer 0）到内层（layer 1），
 * 跨层合并的同一表头单元格只返回一次。
 */
function headerPath(grid: HeaderCell[][], axisIndex: number): HeaderCell[] {
  const path: HeaderCell[] = [];
  const seen = new Set<string>();
  for (let layer = 0; layer < grid.length; layer += 1) {
    const cell = grid[layer]?.[axisIndex];
    if (cell && !seen.has(cell.id)) {
      seen.add(cell.id);
      path.push(cell);
    }
  }
  return path;
}

function label(cell: HeaderCell): string {
  return cell.text === '' ? '（空白表头）' : cell.text;
}

/** 在指定落点上生成完整朗读：先行表头（外→内），再列表头（外→内），最后格值 */
export function readAt(layout: Layout, landing: Landing): Reading | null {
  const rowIndex = indexOfRow(layout, landing.rowId);
  const colIndex = indexOfCol(layout, landing.colId);
  if (rowIndex < 0 || colIndex < 0) return null;
  const cell = layout.cellAt[rowIndex]?.[colIndex];
  if (!cell) return null;

  const rowHeaderPath = headerPath(layout.rowHeaderGrid, rowIndex);
  const colHeaderPath = headerPath(layout.columnHeaderGrid, colIndex);
  const value = cell.value === '' ? '（空）' : cell.value;

  const parts: string[] = [
    ...rowHeaderPath.map(label),
    ...colHeaderPath.map(label),
    value,
  ];
  const announcement = parts.join('，');

  return {
    landing: { ...landing },
    rowIndex,
    colIndex,
    rowHeaderPath,
    colHeaderPath,
    cell,
    value,
    announcement,
  };
}
