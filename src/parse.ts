import type {
  CellValue,
  DataCell,
  HeaderCell,
  Layout,
  ParseResult,
  RawDataCell,
  RawDraft,
  RawHeaderCell,
} from './types';

const HEADER_LAYERS = 2;

function isInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v);
}

function nonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim() !== '';
}

function normalizeText(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v);
}

function normalizeValue(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? '是' : '否';
  return String(v);
}

/** 数据格 value 仅允许字符串/数字/布尔/null；字段缺省（undefined）按 null 处理 */
function isCellValue(v: unknown): v is CellValue {
  if (v === null) return true;
  const t = typeof v;
  return t === 'string' || t === 'number' || t === 'boolean';
}

interface Occupancy<T> {
  grid: (T | undefined)[][];
  errors: string[];
}

function occupy<T extends { id: string }>(
  grid: (T | undefined)[][],
  cell: T,
  rect: { r0: number; c0: number; r1: number; c1: number },
  label: string,
  describe: (owner: T) => string,
  errors: string[],
): void {
  for (let r = rect.r0; r < rect.r1; r += 1) {
    for (let c = rect.c0; c < rect.c1; c += 1) {
      const owner = grid[r]?.[c];
      if (owner) {
        errors.push(`${label}重叠：${describe(cell)} 与 ${describe(owner)} 占用了同一位置 (层/行 ${r}, 列 ${c})`);
      } else {
        if (!grid[r]) grid[r] = [];
        grid[r][c] = cell;
      }
    }
  }
}

function findHoles<T>(grid: (T | undefined)[][], rows: number, cols: number, label: string): string[] {
  const errors: string[] = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      if (!grid[r]?.[c]) {
        errors.push(`${label}存在空洞：位置 (层/行 ${r}, 列 ${c}) 没有任何单元格覆盖`);
      }
    }
  }
  return errors;
}

/**
 * 解析并校验一份排版稿。
 * 失败时返回全部可定位的原因（空洞、重叠、编号缺失等），不抛异常。
 */
export function parseDraft(input: unknown): ParseResult {
  const errors: string[] = [];

  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, errors: ['稿件必须是 JSON 对象'] };
  }
  const raw = input as RawDraft;

  if (!isInt(raw.rowCount) || raw.rowCount <= 0) {
    errors.push('rowCount 必须是正整数');
  }
  if (!isInt(raw.colCount) || raw.colCount <= 0) {
    errors.push('colCount 必须是正整数');
  }
  if (errors.length > 0) return { ok: false, errors };

  const rowCount = raw.rowCount;
  const colCount = raw.colCount;

  // ---- 稳定编号 -----------------------------------------------------------
  let rowIds: string[];
  let colIds: string[];
  if (raw.rowIds === undefined) {
    rowIds = Array.from({ length: rowCount }, (_, i) => `R${i}`);
  } else {
    rowIds = [];
    if (!Array.isArray(raw.rowIds)) {
      errors.push('rowIds 必须是字符串数组');
    } else if (raw.rowIds.length !== rowCount) {
      errors.push(`rowIds 长度 ${raw.rowIds.length} 与 rowCount ${rowCount} 不一致`);
    } else {
      raw.rowIds.forEach((id, i) => {
        if (!nonEmptyString(id)) {
          errors.push(`rowIds[${i}] 必须是非空字符串`);
        } else if (rowIds.includes(id)) {
          errors.push(`行稳定编号重复：${id}`);
        } else {
          rowIds.push(id);
        }
      });
    }
  }
  if (raw.colIds === undefined) {
    colIds = Array.from({ length: colCount }, (_, i) => `C${i}`);
  } else {
    colIds = [];
    if (!Array.isArray(raw.colIds)) {
      errors.push('colIds 必须是字符串数组');
    } else if (raw.colIds.length !== colCount) {
      errors.push(`colIds 长度 ${raw.colIds.length} 与 colCount ${colCount} 不一致`);
    } else {
      raw.colIds.forEach((id, i) => {
        if (!nonEmptyString(id)) {
          errors.push(`colIds[${i}] 必须是非空字符串`);
        } else if (colIds.includes(id)) {
          errors.push(`列稳定编号重复：${id}`);
        } else {
          colIds.push(id);
        }
      });
    }
  }
  if (errors.length > 0) return { ok: false, errors };

  // ---- 表头 ---------------------------------------------------------------
  const parseHeaders = (
    list: unknown,
    region: 'columnHeaders' | 'rowHeaders',
    axisSize: number,
    idPrefix: string,
  ): { cells: HeaderCell[]; grid: HeaderCell[][]; errors: string[] } => {
    const regionLabel = region === 'columnHeaders' ? '上方列表头' : '左侧行表头';
    const out: HeaderCell[] = [];
    const grid: HeaderCell[][] = Array.from({ length: HEADER_LAYERS }, () => []);
    const localErrors: string[] = [];
    const seenIds = new Set<string>();

    if (list === undefined) return { cells: out, grid, errors: localErrors };
    if (!Array.isArray(list)) {
      localErrors.push(`${regionLabel}必须是数组`);
      return { cells: out, grid, errors: localErrors };
    }

    list.forEach((item, idx) => {
      const where = `${regionLabel}[${idx}]`;
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        localErrors.push(`${where} 必须是对象`);
        return;
      }
      const h = item as RawHeaderCell;
      if (!isInt(h.layer) || h.layer < 0 || h.layer >= HEADER_LAYERS) {
        localErrors.push(`${where} 的 layer 必须是 0（外层）或 1（内层）`);
        return;
      }
      if (!isInt(h.start) || h.start < 0 || h.start >= axisSize) {
        localErrors.push(`${where} 的 start 超出 0..${axisSize - 1}`);
        return;
      }
      const span = h.span === undefined ? 1 : h.span;
      const layerSpan = h.layerSpan === undefined ? 1 : h.layerSpan;
      if (!isInt(span) || span <= 0) {
        localErrors.push(`${where} 的 span 必须是正整数`);
        return;
      }
      if (!isInt(layerSpan) || layerSpan <= 0 || h.layer + layerSpan > HEADER_LAYERS) {
        localErrors.push(`${where} 的 layerSpan 越界（表头共 ${HEADER_LAYERS} 层）`);
        return;
      }
      if (h.start + span > axisSize) {
        localErrors.push(`${where} 越过边界：start=${h.start}, span=${span}, 轴长=${axisSize}`);
        return;
      }
      const id = nonEmptyString(h.id) ? (h.id as string) : `${idPrefix}:L${h.layer}:${h.start}`;
      if (seenIds.has(id)) {
        localErrors.push(`${where} 的编号 ${id} 在${regionLabel}内重复`);
        return;
      }
      seenIds.add(id);
      const cell: HeaderCell = {
        ...h,
        id,
        text: normalizeText(h.text),
        span,
        layerSpan,
      };
      out.push(cell);
      const occ: Occupancy<HeaderCell> = { grid, errors: localErrors };
      occupy(
        occ.grid,
        cell,
        { r0: h.layer, c0: h.start, r1: h.layer + layerSpan, c1: h.start + span },
        regionLabel,
        (o) => `${where}#${o.id}`,
        occ.errors,
      );
    });

    localErrors.push(...findHoles(grid, HEADER_LAYERS, axisSize, regionLabel));
    return { cells: out, grid, errors: localErrors };
  };

  const colHeaderResult = parseHeaders(raw.columnHeaders, 'columnHeaders', colCount, 'ch');
  const rowHeaderResult = parseHeaders(raw.rowHeaders, 'rowHeaders', rowCount, 'rh');
  errors.push(...colHeaderResult.errors, ...rowHeaderResult.errors);

  // ---- 数据单元格 ----------------------------------------------------------
  const cells: DataCell[] = [];
  const cellAt: DataCell[][] = Array.from({ length: rowCount }, () => []);
  const rowIndexById = new Map(rowIds.map((id, i) => [id, i]));
  const colIndexById = new Map(colIds.map((id, i) => [id, i]));
  const seenCellIds = new Set<string>();

  if (raw.cells !== undefined && !Array.isArray(raw.cells)) {
    errors.push('cells 必须是数组');
  } else {
    const list: unknown[] = raw.cells ?? [];
    list.forEach((item, idx) => {
      const where = `cells[${idx}]`;
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        errors.push(`${where} 必须是对象`);
        return;
      }
      const c = item as RawDataCell;
      if (!nonEmptyString(c.rowId)) {
        errors.push(`${where} 缺少 rowId`);
        return;
      }
      if (!nonEmptyString(c.colId)) {
        errors.push(`${where} 缺少 colId`);
        return;
      }
      if (c.value !== undefined && !isCellValue(c.value)) {
        errors.push(`${where} 的 value 只允许字符串、数字、布尔或 null（对象/数组不支持）`);
        return;
      }
      const r0 = rowIndexById.get(c.rowId);
      const c0 = colIndexById.get(c.colId);
      if (r0 === undefined) {
        errors.push(`${where} 的 rowId "${c.rowId}" 不在行稳定编号中`);
        return;
      }
      if (c0 === undefined) {
        errors.push(`${where} 的 colId "${c.colId}" 不在列稳定编号中`);
        return;
      }
      const width = c.width === undefined ? 1 : c.width;
      const height = c.height === undefined ? 1 : c.height;
      if (!isInt(width) || width <= 0) {
        errors.push(`${where} 的 width 必须是正整数`);
        return;
      }
      if (!isInt(height) || height <= 0) {
        errors.push(`${where} 的 height 必须是正整数`);
        return;
      }
      if (c0 + width > colCount) {
        errors.push(`${where} 横向越界：colId=${c.colId}, width=${width}, 列数=${colCount}`);
        return;
      }
      if (r0 + height > rowCount) {
        errors.push(`${where} 纵向越界：rowId=${c.rowId}, height=${height}, 行数=${rowCount}`);
        return;
      }
      const id = nonEmptyString(c.id) ? (c.id as string) : `cell:${c.rowId}:${c.colId}`;
      if (seenCellIds.has(id)) {
        errors.push(`${where} 的编号 ${id} 在数据区重复`);
        return;
      }
      seenCellIds.add(id);
      const covers: DataCell['covers'] = [];
      for (let r = r0; r < r0 + height; r += 1) {
        for (let cc = c0; cc < c0 + width; cc += 1) {
          covers.push({ rowIndex: r, colIndex: cc });
        }
      }
      const cell: DataCell = {
        ...c,
        id,
        width,
        height,
        value: normalizeValue(c.value),
        rawValue: c.value === undefined ? null : c.value,
        covers,
      };
      cells.push(cell);
      occupy(
        cellAt,
        cell,
        { r0, c0, r1: r0 + height, c1: c0 + width },
        '数据区',
        (o) => `${where}(rowId=${o.rowId}, colId=${o.colId})`,
        errors,
      );
    });
    errors.push(...findHoles(cellAt, rowCount, colCount, '数据区'));
  }

  if (errors.length > 0) return { ok: false, errors };

  const layout: Layout = {
    name: nonEmptyString(raw.name) ? (raw.name as string) : '未命名稿件',
    rowCount,
    colCount,
    rowIds,
    colIds,
    columnHeaders: colHeaderResult.cells,
    rowHeaders: rowHeaderResult.cells,
    cells,
    cellAt,
    columnHeaderGrid: colHeaderResult.grid,
    rowHeaderGrid: rowHeaderResult.grid,
  };
  return { ok: true, layout };
}
