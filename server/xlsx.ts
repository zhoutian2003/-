import type { SupplierPurchase } from "../shared/contracts";
import { normalizeRawMaterialWeightScale } from "../shared/contracts";
import { movementFlowLabel } from "../src/movementFlow";
import { addDecimals, canonicalDecimal } from "./decimal";

export interface PreciseNumberCell {
  kind: "precise-number";
  value: string;
  scale?: number;
}

export interface WorksheetColumn {
  header: string;
  key: string;
  width: number;
  type?:
    | "text"
    | "number"
    | "currency"
    | "signedNumber"
    | "decimal3"
    | "preciseNumber"
    | "preciseCurrency"
    | "preciseSignedNumber";
  wrapText?: boolean;
}

export type WorksheetRow = Record<
  string,
  string | number | PreciseNumberCell | null
>;

export interface WorksheetMerge {
  startRow: number;
  endRow: number;
  startColumn: number;
  endColumn: number;
}

export interface WorkbookSheet {
  name: string;
  columns: WorksheetColumn[];
  rows: WorksheetRow[];
  merges?: WorksheetMerge[];
}

const textEncoder = new TextEncoder();
const crcTable = buildCrcTable();

export function createXlsxBuffer(
  sheetName: string,
  columns: WorksheetColumn[],
  rows: WorksheetRow[],
  merges: WorksheetMerge[] = [],
) {
  return createXlsxWorkbookBuffer([{ name: sheetName, columns, rows, merges }]);
}

export function createXlsxWorkbookBuffer(sheets: WorkbookSheet[]) {
  if (!sheets.length) throw new Error("工作簿至少需要一个工作表");
  const sheetNames = uniqueWorksheetNames(sheets.map((sheet) => sheet.name));
  const entries = [
    {
      name: "[Content_Types].xml",
      data: xmlBytes(contentTypesXml(sheets.length)),
    },
    { name: "_rels/.rels", data: xmlBytes(rootRelsXml()) },
    { name: "xl/workbook.xml", data: xmlBytes(workbookXml(sheetNames)) },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: xmlBytes(workbookRelsXml(sheets.length)),
    },
    { name: "xl/styles.xml", data: xmlBytes(stylesXml()) },
    ...sheets.map((sheet, index) => ({
      name: `xl/worksheets/sheet${index + 1}.xml`,
      data: xmlBytes(
        worksheetXml(sheet.columns, sheet.rows, sheet.merges ?? []),
      ),
    })),
  ];

  return zip(entries);
}

export function inventoryExportRows(rows: Record<string, unknown>[]) {
  return rows.map((row) => ({
    departmentName: text(row.departmentName) || "全公司",
    name: text(row.name),
    sku: text(row.sku) || "-",
    category: text(row.category) || "-",
    inboundAveragePrice: nullableNumber(row.inboundAveragePrice),
    stock: number(row.stock),
    minStock: number(row.minStock),
    unit: text(row.unit),
    recycling: row.requiresRecycling ? "需要回收" : "无需回收",
    status: row.lowStock ? "低库存" : "正常",
  }));
}

export function movementExportRows(rows: Record<string, unknown>[]) {
  return rows.map((row) => ({
    createdAt: displayDate(row.createdAt),
    departmentName: text(row.departmentName) || "-",
    relatedDepartmentName: text(row.relatedDepartmentName) || "-",
    category: text(row.category) || "-",
    itemName: text(row.itemName),
    sku: text(row.sku) || "-",
    movementType:
      text(row.movementType) === "inbound"
        ? "入库"
        : text(row.movementType) === "outbound"
          ? "出库"
          : "调整",
    flowType: movementFlowLabel(text(row.flowType)),
    quantityDelta: preciseNumber(row.sourceQuantity ?? row.quantityDelta),
    unitPrice: preciseNumber(row.sourceUnitPrice ?? row.unitPrice),
    amount: preciseNumber(row.sourceAmount ?? row.amount),
    transactionId: nullableNumber(row.transactionId),
    operatorName: text(row.operatorName) || "-",
    reason: reasonNotes(row.movementType, row.reason, row.notes),
  }));
}

export function rawMaterialReceiptExportData(
  receipts: Record<string, unknown>[],
) {
  const rows: WorksheetRow[] = [];
  const merges: WorksheetMerge[] = [];
  for (const receipt of receipts) {
    const groups = Array.isArray(receipt.groups) ? receipt.groups : [];
    const receiptStartRow = rows.length + 2;
    let firstReceiptRow = true;
    for (const rawGroup of groups) {
      const group = rawGroup as Record<string, unknown>;
      const lines = Array.isArray(group.lines) ? group.lines : [];
      const groupStartRow = rows.length + 2;
      let firstGroupRow = true;
      for (const rawLine of lines) {
        const line = rawLine as Record<string, unknown>;
        rows.push({
          receiptDate: firstReceiptRow ? displayDate(receipt.receiptDate) : "",
          vehicleNumber: firstReceiptRow ? text(receipt.vehicleNumber) : "",
          name: firstGroupRow ? text(group.name) : "",
          specification: text(line.specification),
          unit: text(line.unit),
          quantity: number(line.quantity),
          documentWeight: firstGroupRow
            ? rawMaterialWeightNumber(
                group.documentWeight,
                group.documentWeightScale,
              )
            : "",
          unitPrice:
            firstGroupRow && group.unitPrice !== null
              ? number(group.unitPrice)
              : "",
          amount:
            firstGroupRow && group.amount !== null ? number(group.amount) : "",
          weighbridgeWeight: firstGroupRow
            ? rawMaterialWeightNumber(
                group.weighbridgeWeight,
                group.weighbridgeWeightScale,
              )
            : "",
          weightDifference: firstGroupRow
            ? rawMaterialWeightNumber(
                group.weightDifference,
                group.weightDifferenceScale,
              )
            : "",
          supplierName: firstGroupRow ? text(group.supplierName) : "",
        });
        firstReceiptRow = false;
        firstGroupRow = false;
      }
      const groupEndRow = rows.length + 1;
      if (groupEndRow > groupStartRow) {
        for (const column of [2, 6, 7, 8, 9, 10, 11]) {
          merges.push({
            startRow: groupStartRow,
            endRow: groupEndRow,
            startColumn: column,
            endColumn: column,
          });
        }
      }
    }
    const receiptEndRow = rows.length + 1;
    if (receiptEndRow > receiptStartRow) {
      for (const column of [0, 1]) {
        merges.push({
          startRow: receiptStartRow,
          endRow: receiptEndRow,
          startColumn: column,
          endColumn: column,
        });
      }
    }
  }
  return { rows, merges };
}

export function rawMaterialReceiptExportRows(
  receipts: Record<string, unknown>[],
) {
  return rawMaterialReceiptExportData(receipts).rows;
}

export function productOutboundExportRows(
  rows: Record<string, unknown>[],
): WorksheetRow[] {
  const exportRows: WorksheetRow[] = [];

  for (const row of rows) {
    const components = Array.isArray(row.components) ? row.components : [];
    if (!components.length) {
      exportRows.push({
        outboundAt: displayDate(row.outboundAt),
        productName: text(row.productName),
        projectName: text(row.projectName),
        sourceDepartmentName: text(row.sourceDepartmentName),
        finishedQuantity: number(row.finishedQuantity),
        componentName: "-",
        quantity: null,
        costAmount: nullableNumber(row.costAmount),
        notes: text(row.notes) || "-",
      });
      continue;
    }

    for (const [index, component] of components.entries()) {
      const componentRow = component as Record<string, unknown>;
      const sku = text(componentRow.sku);
      const unit = text(componentRow.unit);
      exportRows.push({
        outboundAt: displayDate(row.outboundAt),
        productName: text(row.productName),
        projectName: text(row.projectName),
        sourceDepartmentName: text(row.sourceDepartmentName),
        finishedQuantity: number(row.finishedQuantity),
        componentName: `${text(componentRow.itemName)} / ${sku || "-"} / ${unit || "-"}`,
        quantity: number(componentRow.quantity),
        costAmount: index === 0 ? nullableNumber(row.costAmount) : null,
        notes: text(row.notes) || "-",
      });
    }
  }

  return exportRows;
}

export function recyclingExportRows(rows: Record<string, unknown>[]) {
  return rows.map((row) => ({
    category: text(row.category) || "-",
    itemName: text(row.itemName),
    sku: text(row.sku) || "-",
    outboundAt: displayDate(row.outboundAt),
    recoveredAt: nullableText(row.recoveredAt)
      ? displayDate(row.recoveredAt)
      : "-",
    usagePersonName: text(row.usagePersonName) || "-",
    quantity: number(row.quantity),
    status: nullableText(row.recoveredAt) ? "已回收" : "未回收",
    recoveryOperatorName: text(row.recoveryOperatorName) || "-",
    notes: text(row.outboundNotes) || "-",
  }));
}

export const inventoryColumns: WorksheetColumn[] = [
  { header: "品种类别", key: "category", width: 16 },
  { header: "商品", key: "name", width: 24 },
  { header: "规格", key: "sku", width: 22 },
  {
    header: "库存均价",
    key: "inboundAveragePrice",
    width: 16,
    type: "currency",
  },
  { header: "库存", key: "stock", width: 10, type: "number" },
  { header: "最低库存", key: "minStock", width: 12, type: "number" },
  { header: "单位", key: "unit", width: 10 },
  { header: "回收", key: "recycling", width: 12 },
  { header: "状态", key: "status", width: 12 },
];

export const movementColumns: WorksheetColumn[] = [
  { header: "时间", key: "createdAt", width: 22 },
  { header: "归属部门", key: "departmentName", width: 14 },
  { header: "关联部门", key: "relatedDepartmentName", width: 14 },
  { header: "品种类别", key: "category", width: 16 },
  { header: "商品", key: "itemName", width: 17 },
  { header: "规格", key: "sku", width: 14 },
  { header: "类型", key: "movementType", width: 10 },
  { header: "业务", key: "flowType", width: 14 },
  {
    header: "数量",
    key: "quantityDelta",
    width: 10,
    type: "preciseSignedNumber",
  },
  { header: "单价", key: "unitPrice", width: 12, type: "preciseCurrency" },
  { header: "成本流转", key: "amount", width: 14, type: "preciseNumber" },
  { header: "业务事务号", key: "transactionId", width: 14, type: "number" },
  { header: "操作人", key: "operatorName", width: 12 },
  { header: "备注列/使用人", key: "reason", width: 28 },
];

export const supplierPurchaseColumns: WorksheetColumn[] = [
  { header: "日期", key: "purchasedAt", width: 14 },
  { header: "名称", key: "itemName", width: 24 },
  { header: "型号", key: "sku", width: 18 },
  { header: "单位", key: "unit", width: 10 },
  { header: "数量", key: "quantity", width: 10, type: "preciseNumber" },
  { header: "单价", key: "unitPrice", width: 14, type: "preciseCurrency" },
  { header: "金额", key: "amount", width: 14, type: "preciseCurrency" },
  { header: "备注", key: "notes", width: 30 },
];

export function supplierPurchaseExportRows(rows: SupplierPurchase[]) {
  if (!rows.length) return [];
  const amountValues: string[] = [];
  let missingAmountCount = 0;
  const result: WorksheetRow[] = rows.map((row) => {
    const amountSource = decimalSource(row.sourceAmount, row.amount);
    if (amountSource === null) missingAmountCount += 1;
    else amountValues.push(amountSource);
    return {
      purchasedAt: displayDate(row.purchasedAt),
      itemName: row.itemName,
      sku: row.sku || "-",
      unit: row.unit || "-",
      quantity: preciseNumber(decimalSource(row.sourceQuantity, row.quantity)),
      unitPrice: preciseNumber(
        decimalSource(row.sourceUnitPrice, row.unitPrice),
      ),
      amount: preciseNumber(amountSource),
      notes: row.notes || "-",
    };
  });
  result.push({
    purchasedAt: "",
    itemName: "合计",
    sku: "",
    unit: "",
    quantity: null,
    unitPrice: null,
    amount: preciseNumber(addDecimals(amountValues)),
    notes:
      missingAmountCount > 0 ? `其中 ${missingAmountCount} 条金额缺失` : "",
  });
  return result;
}

export const rawMaterialReceiptColumns: WorksheetColumn[] = [
  { header: "日期", key: "receiptDate", width: 14 },
  { header: "车牌号", key: "vehicleNumber", width: 16 },
  { header: "名称", key: "name", width: 20 },
  { header: "型号规格", key: "specification", width: 22 },
  { header: "单位", key: "unit", width: 10 },
  { header: "数量", key: "quantity", width: 10, type: "number" },
  { header: "开单重量", key: "documentWeight", width: 14, type: "decimal3" },
  { header: "单价", key: "unitPrice", width: 14, type: "currency" },
  { header: "金额", key: "amount", width: 14, type: "currency" },
  {
    header: "过磅重量",
    key: "weighbridgeWeight",
    width: 14,
    type: "decimal3",
  },
  {
    header: "下差",
    key: "weightDifference",
    width: 12,
    type: "decimal3",
  },
  { header: "供货单位", key: "supplierName", width: 22 },
];

export const productOutboundColumns: WorksheetColumn[] = [
  { header: "制作日期", key: "outboundAt", width: 16 },
  { header: "产品名称", key: "productName", width: 24 },
  { header: "使用项目", key: "projectName", width: 24 },
  { header: "制作部门", key: "sourceDepartmentName", width: 18 },
  { header: "成品数量", key: "finishedQuantity", width: 12, type: "number" },
  { header: "使用库存", key: "componentName", width: 34 },
  { header: "数量", key: "quantity", width: 10, type: "number" },
  { header: "成本", key: "costAmount", width: 14, type: "currency" },
  { header: "备注", key: "notes", width: 28 },
];

export const recyclingColumns: WorksheetColumn[] = [
  { header: "品种类别", key: "category", width: 16 },
  { header: "商品", key: "itemName", width: 24 },
  { header: "规格", key: "sku", width: 18 },
  { header: "出库时间", key: "outboundAt", width: 16 },
  { header: "回收时间", key: "recoveredAt", width: 16 },
  { header: "使用人", key: "usagePersonName", width: 16 },
  { header: "回收数量", key: "quantity", width: 12, type: "number" },
  { header: "回收状态", key: "status", width: 12 },
  { header: "操作人", key: "recoveryOperatorName", width: 12 },
  { header: "备注", key: "notes", width: 28 },
];

export const purchaseImportColumns: WorksheetColumn[] = [
  { header: "日期", key: "purchasedAt", width: 14 },
  { header: "品种类别", key: "category", width: 16 },
  { header: "名称", key: "itemName", width: 24 },
  { header: "规格型号", key: "sku", width: 20 },
  { header: "单位", key: "unit", width: 10 },
  { header: "数量", key: "quantity", width: 10, type: "number" },
  { header: "单价", key: "unitPrice", width: 12, type: "currency" },
  { header: "金额", key: "totalAmount", width: 14, type: "currency" },
  { header: "备注", key: "notes", width: 28 },
  { header: "供货商", key: "supplierName", width: 20 },
  { header: "回收属性", key: "requiresRecycling", width: 12, type: "number" },
];

function worksheetXml(
  columns: WorksheetColumn[],
  rows: WorksheetRow[],
  merges: WorksheetMerge[],
) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
  <cols>${columns
    .map(
      (column, index) =>
        `<col min="${index + 1}" max="${index + 1}" width="${column.width}" customWidth="1"/>`,
    )
    .join("")}</cols>
  <sheetData>
    <row r="1" ht="22" customHeight="1">${columns
      .map((column, index) => cell(index, 1, column.header, 1, "text"))
      .join("")}</row>
    ${rows
      .map(
        (row, rowIndex) =>
          `<row r="${rowIndex + 2}">${columns
            .map((column, columnIndex) =>
              cell(
                columnIndex,
                rowIndex + 2,
                row[column.key],
                styleForColumn(column),
                column.type ?? "text",
              ),
            )
            .join("")}</row>`,
      )
      .join("")}
  </sheetData>
  <autoFilter ref="A1:${columnName(columns.length - 1)}${Math.max(rows.length + 1, 1)}"/>
  ${
    merges.length
      ? `<mergeCells count="${merges.length}">${merges
          .map(
            (merge) =>
              `<mergeCell ref="${columnName(merge.startColumn)}${merge.startRow}:${columnName(merge.endColumn)}${merge.endRow}"/>`,
          )
          .join("")}</mergeCells>`
      : ""
  }
</worksheet>`;
}

function cell(
  columnIndex: number,
  rowNumber: number,
  value: string | number | PreciseNumberCell | null | undefined,
  styleId: number,
  type: WorksheetColumn["type"] | "text",
) {
  const ref = `${columnName(columnIndex)}${rowNumber}`;
  if (value === null || value === undefined)
    return `<c r="${ref}" s="2" t="inlineStr"><is><t>-</t></is></c>`;
  if (isPreciseNumber(value))
    return `<c r="${ref}" s="${
      value.scale === undefined
        ? styleId
        : rawMaterialWeightStyleId(value.scale)
    }"><v>${value.value}</v></c>`;
  if (typeof value === "number" && Number.isFinite(value))
    return `<c r="${ref}" s="${styleId}"><v>${value}</v></c>`;
  if (type !== "text")
    return `<c r="${ref}" s="2" t="inlineStr"><is><t>${escapeXml(String(value))}</t></is></c>`;
  return `<c r="${ref}" s="${styleId}" t="inlineStr"><is><t>${escapeXml(String(value))}</t></is></c>`;
}

function styleForColumn(column: WorksheetColumn) {
  if (column.wrapText) return 6;
  if (column.type === "currency") return 3;
  if (column.type === "signedNumber") return 4;
  if (column.type === "number") return 5;
  if (column.type === "decimal3") return 7;
  if (column.type === "preciseNumber") return 8;
  if (column.type === "preciseCurrency") return 9;
  if (column.type === "preciseSignedNumber") return 10;
  return 2;
}

function rawMaterialWeightStyleId(scale: number) {
  return 11 + normalizeRawMaterialWeightScale(scale);
}

function stylesXml() {
  const rawMaterialWeightFormats = Array.from(
    { length: 7 },
    (_, scale) =>
      `<numFmt numFmtId="${164 + scale}" formatCode="0${
        scale ? `.${"0".repeat(scale)}` : ""
      }"/>`,
  ).join("");
  const rawMaterialWeightStyles = Array.from(
    { length: 7 },
    (_, scale) =>
      `<xf numFmtId="${164 + scale}" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`,
  ).join("\n    ");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="7">${rawMaterialWeightFormats}</numFmts>
  <fonts count="2">
    <font><sz val="11"/><name val="Microsoft YaHei"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Microsoft YaHei"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF374151"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border><left style="thin"><color rgb="FF000000"/></left><right style="thin"><color rgb="FF000000"/></right><top style="thin"><color rgb="FF000000"/></top><bottom style="thin"><color rgb="FF000000"/></bottom><diagonal/></border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="18">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFill="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="4" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="4" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="4" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="4" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="4" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="4" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="4" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    ${rawMaterialWeightStyles}
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
}

function preciseNumber(value: unknown): PreciseNumberCell | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" && typeof value !== "number") return null;
  const canonical = canonicalDecimal(value);
  return canonical === null
    ? null
    : { kind: "precise-number", value: canonical };
}

function rawMaterialWeightNumber(
  value: unknown,
  scale: unknown,
): PreciseNumberCell | null {
  const cell = preciseNumber(value);
  return cell
    ? { ...cell, scale: normalizeRawMaterialWeightScale(scale) }
    : null;
}

function isPreciseNumber(value: unknown): value is PreciseNumberCell {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    value.kind === "precise-number" &&
    "value" in value &&
    typeof value.value === "string"
  );
}

function decimalSource(
  source: string | null | undefined,
  fallback: number | null,
) {
  if (source) return canonicalDecimal(source);
  return fallback === null ? null : canonicalDecimal(fallback);
}

function contentTypesXml(sheetCount: number) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  ${Array.from(
    { length: sheetCount },
    (_, index) =>
      `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
  ).join("\n  ")}
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;
}

function rootRelsXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;
}

function workbookXml(sheetNames: string[]) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${sheetNames
    .map(
      (sheetName, index) =>
        `<sheet name="${escapeXml(sheetName)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
    )
    .join("")}</sheets>
</workbook>`;
}

function workbookRelsXml(sheetCount: number) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${Array.from(
    { length: sheetCount },
    (_, index) =>
      `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
  ).join("\n  ")}
  <Relationship Id="rId${sheetCount + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;
}

function uniqueWorksheetNames(names: string[]) {
  const used = new Set<string>();
  return names.map((value) => {
    const base = sanitizeWorksheetName(value);
    let candidate = base;
    let suffixNumber = 2;
    while (used.has(candidate.toLocaleLowerCase())) {
      const suffix = ` (${suffixNumber})`;
      candidate = `${base.slice(0, Math.max(1, 31 - suffix.length))}${suffix}`;
      suffixNumber += 1;
    }
    used.add(candidate.toLocaleLowerCase());
    return candidate;
  });
}

function sanitizeWorksheetName(value: string) {
  const sanitized = text(value)
    .replace(/[\\/*?:[\]]/g, "_")
    .replace(/^'+|'+$/g, "")
    .trim();
  return (sanitized || "工作表").slice(0, 31);
}

function zip(entries: Array<{ name: string; data: Uint8Array }>) {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const fileName = textEncoder.encode(entry.name);
    const crc = crc32(entry.data);
    const localHeader = new Uint8Array(30 + fileName.length);
    const localView = new DataView(localHeader.buffer);

    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0, true);
    localView.setUint16(8, 0, true);
    localView.setUint16(10, 0, true);
    localView.setUint16(12, 0, true);
    localView.setUint32(14, crc, true);
    localView.setUint32(18, entry.data.length, true);
    localView.setUint32(22, entry.data.length, true);
    localView.setUint16(26, fileName.length, true);
    localHeader.set(fileName, 30);

    localParts.push(localHeader, entry.data);

    const centralHeader = new Uint8Array(46 + fileName.length);
    const centralView = new DataView(centralHeader.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint16(12, 0, true);
    centralView.setUint16(14, 0, true);
    centralView.setUint32(16, crc, true);
    centralView.setUint32(20, entry.data.length, true);
    centralView.setUint32(24, entry.data.length, true);
    centralView.setUint16(28, fileName.length, true);
    centralView.setUint32(42, offset, true);
    centralHeader.set(fileName, 46);
    centralParts.push(centralHeader);

    offset += localHeader.length + entry.data.length;
  }

  const centralOffset = offset;
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);

  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, centralOffset, true);

  return Buffer.concat([...localParts, ...centralParts, end]);
}

function buildCrcTable() {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1)
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
}

function crc32(data: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of data) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function xmlBytes(value: string) {
  return textEncoder.encode(value.trim());
}

function columnName(index: number) {
  let dividend = index + 1;
  let name = "";
  while (dividend > 0) {
    const modulo = (dividend - 1) % 26;
    name = String.fromCharCode(65 + modulo) + name;
    dividend = Math.floor((dividend - modulo) / 26);
  }
  return name;
}

function escapeXml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function text(value: unknown) {
  return String(value ?? "").trim();
}

function nullableText(value: unknown) {
  const result = text(value);
  return result || null;
}

function number(value: unknown) {
  const result = Number(value);
  return Number.isFinite(result) ? result : 0;
}

function nullableNumber(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}

function reasonNotes(
  movementTypeValue: unknown,
  reasonValue: unknown,
  notesValue: unknown,
) {
  const movementType = text(movementTypeValue);
  const reason = text(reasonValue);
  const notes = text(notesValue);
  if (movementType === "inbound") return notes;
  if (reason && notes) return `${reason} / ${notes}`;
  return reason || notes || "-";
}

function displayDate(value: unknown) {
  const result = text(value);
  const match = result.match(/^(\d{4}-\d{2}-\d{2})/);
  return match?.[1] ?? result;
}
