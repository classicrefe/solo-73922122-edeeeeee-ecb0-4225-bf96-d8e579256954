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

/** JSON 数据格允许的值类型；字段缺省按 null 处理，应用勘误时原样保留类型 */
export type CellValue = string | number | boolean | null;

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
  value?: CellValue;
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
  /** 展示用值（布尔转“是/否”，null/缺省转空串） */
  value: string;
  /** 原始 JSON 值（字段缺省归一为 null），勘误应用时据此保留 JSON 值类型 */
  rawValue: CellValue;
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
  /** 最近一次成功载入的原始 JSON（用于勘误应用后再导出，保留值类型） */
  raw: RawDraft | null;
}

/** 一条勘误：校对员在 A 稿上按 (rowId, colId) 选出的待更正单格 */
export interface ErrataEntry {
  rowId: string;
  colId: string;
  /** 记录清单时 A 稿该单格的原始 JSON 值 */
  oldValue: CellValue;
  /** 记录清单时 B 稿同编号单格的原始 JSON 值（B 缺位置时为 null） */
  newValue: CellValue;
}

/** 一次整批应用被退回的逐项原因（位置 + 原因） */
export interface ErrataRejection {
  rowId: string;
  colId: string;
  reason: string;
}

export interface ApplyErrataSuccess {
  ok: true;
  /** 更正后的完整 A 稿（可再次载入/导出） */
  corrected: RawDraft;
  /** 更正稿的规整布局（用于直接替换 A 槽，无需再走一次文本载入） */
  layout: Layout;
  /** 更正稿的 JSON 文本 */
  source: string;
  /** 因改后值不同而被拆开的原合并格锚点 */
  splitCells: Array<{ rowId: string; colId: string }>;
}

export interface ApplyErrataFailure {
  ok: false;
  rejections: ErrataRejection[];
}

export type ApplyErrataResult = ApplyErrataSuccess | ApplyErrataFailure;

export interface ProofState {
  slots: Record<SlotId, SlotState>;
  active: SlotId | null;
  landing: Landing | null;
  /** 最近一次朗读句（供 aria-live 区域与读屏面板展示） */
  announcement: string | null;
  /** 换稿/替换失败时的提示原因；成功后置空 */
  notice: string | null;
  /** 勘误清单（按加入顺序） */
  errata: ErrataEntry[];
  /** 最近一次成功应用勘误后导出的 JSON 文本 */
  correctedSource: string | null;
}
