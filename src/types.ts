/**
 * 领域类型定义。
 *
 * 两份“排版稿”各自是一份 RawDraft JSON：
 * - 数据行/列带稳定编号（rowIds / colIds，也可用单元格上的 rowId/colId 标注）；
 * - 上方列表头两层、左侧行表头两层，表头区内允许矩形合并；
 * - 数据区内允许矩形合并，单元格按“合并前的单格”定义（rowId+colId），
 *   宽/高大于 1 即合并矩形；
 * - 落点（landing）永远按合并前的单格坐标 (rowId, colId) 记录。
 */

/** 原始表头单元格：两层表头中的一个（可跨多列/多行/多层的矩形） */
export interface RawHeaderCell {
  /** 稳定单元格编号，用于“同一表头只读一次”的去重；缺省时自动生成 */
  id?: string;
  text?: string | null;
  /** 起点层，0 = 外层，1 = 内层 */
  layer: number;
  /** 列表头：沿数据列方向的起点/跨度；行表头：沿数据行方向的起点/跨度 */
  start: number;
  span?: number;
  /** 跨层数（沿层方向的高度），缺省 1 */
  layerSpan?: number;
}

/** 原始数据单元格：rowId+colId 是合并前单格坐标，width/height 构成合并矩形 */
export interface RawDataCell {
  /** 稳定单元格编号（可选，仅用于检查重复） */
  id?: string;
  rowId: string;
  colId: string;
  /** 横向（列方向）跨度，缺省 1 */
  width?: number;
  /** 纵向（行方向）跨度，缺省 1 */
  height?: number;
  value?: string | number | boolean | null;
}

export interface RawDraft {
  name?: string;
  rowCount: number;
  colCount: number;
  /** 数据行稳定编号，长度须等于 rowCount */
  rowIds?: string[];
  /** 数据列稳定编号，长度须等于 colCount */
  colIds?: string[];
  columnHeaders?: RawHeaderCell[];
  rowHeaders?: RawHeaderCell[];
  cells?: RawDataCell[];
}

/** 规整后的表头单元格（所有跨度字段已补默认值） */
export interface HeaderCell extends RawHeaderCell {
  id: string;
  text: string;
  span: number;
  layerSpan: number;
}

/** 规整后的数据单元格 */
export interface DataCell extends RawDataCell {
  id: string;
  width: number;
  height: number;
  value: string;
  /** 合并矩形覆盖到的全部单格坐标（含自身） */
  covers: Array<{ rowIndex: number; colIndex: number }>;
}

export interface Layout {
  name: string;
  rowCount: number;
  colCount: number;
  rowIds: string[];
  colIds: string[];
  columnHeaders: HeaderCell[];
  rowHeaders: HeaderCell[];
  cells: DataCell[];
  /** 每个数据单格 -> 覆盖它的单元格（合并格在所有成员单格上都可查到） */
  cellAt: DataCell[][];
  /** 表头网格：columnHeaderGrid[layer][colIndex] / rowHeaderGrid[layer][rowIndex] */
  columnHeaderGrid: HeaderCell[][];
  rowHeaderGrid: HeaderCell[][];
}

export interface ParseFailure {
  ok: false;
  errors: string[];
}

export interface ParseSuccess {
  ok: true;
  layout: Layout;
}

export type ParseResult = ParseSuccess | ParseFailure;

export type Direction = 'up' | 'down' | 'left' | 'right';

export interface Landing {
  rowId: string;
  colId: string;
}

/** 一次落点的读屏文案 */
export interface Reading {
  landing: Landing;
  rowIndex: number;
  colIndex: number;
  /** 行表头，外→内、同一表头单元格只出现一次 */
  rowHeaderPath: HeaderCell[];
  /** 列表头，外→内、同一表头单元格只出现一次 */
  colHeaderPath: HeaderCell[];
  cell: DataCell;
  value: string;
  /** 完整朗读句 */
  announcement: string;
}

export type SlotId = 'A' | 'B';

export interface SlotState {
  id: SlotId;
  source: string;
  layout: Layout | null;
  /** 最近一次载入/替换失败的原因 */
  error: string | null;
}

export interface ProofState {
  slots: Record<SlotId, SlotState>;
  active: SlotId | null;
  landing: Landing | null;
  /** 最近一次朗读句（供 aria-live 区域与读屏面板展示） */
  announcement: string | null;
  /** 换稿/替换失败时的提示原因；成功后置空 */
  notice: string | null;
}
