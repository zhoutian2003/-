import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import ExcelJS from "exceljs";
import type * as SheetJS from "xlsx";
import type {
  PurchaseImportDuplicateBatch,
  PurchaseImportIssue,
  PurchaseImportRow,
  PurchaseSheetPreview,
  PurchaseSheetSummary,
  PurchaseWorkbookPreview,
} from "../shared/contracts";
import type { AppDatabase } from "./db";
import {
  addDecimals,
  canonicalDecimal,
  compareDecimals,
  decimalDifferenceExceeds,
  decimalScale,
  decimalToNumber,
  multiplyDecimals,
  roundDecimal,
} from "./decimal";
import { AppError } from "./errors";
import { getWarehouseDepartmentId } from "./repositories/warehouseRepository";
import { formatBeijingDate, utcToBeijing } from "./time";

const require = createRequire(import.meta.url);
const XLSX = require("xlsx") as typeof SheetJS;

export const purchaseImportHeaders = [
  "日期",
  "品种类别",
  "名称",
  "规格型号",
  "单位",
  "数量",
  "单价",
  "金额",
  "备注",
  "供货商",
  "回收属性",
] as const;

export const purchaseImportMaxRows = 5_000;

interface ImportCell {
  value: unknown;
  text: string;
  error: boolean;
}

interface ImportRow {
  getCell(columnNumber: number): ImportCell;
  eachCell(callback: (cell: ImportCell, columnNumber: number) => void): void;
}

interface ImportWorksheet {
  name: string;
  hidden: boolean;
  parseIssues: PurchaseImportIssue[];
  eachRow(callback: (row: ImportRow, rowNumber: number) => void): void;
  getRow(rowNumber: number): ImportRow;
}

const emptyImportCell: ImportCell = {
  value: null,
  text: "",
  error: false,
};

const legacyOleSignature = Buffer.from([
  0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1,
]);
const legacyBiffBofRecords = new Set([0x0009, 0x0209, 0x0409, 0x0809]);
const sheetJsCellAddress = /^[A-Z]+\d+$/i;

interface ExistingItemPreviewRow {
  category: string;
  name: string;
  sku: string;
  unit: string;
  requiresRecycling: number | string;
}

interface ExistingBatchRow {
  id: number;
  fingerprint: string;
  original_filename: string;
  sheet_name: string;
  operator_name: string;
  created_at: string;
}

export async function parsePurchaseWorkbook(
  buffer: Buffer,
  originalFilename: string,
): Promise<PurchaseWorkbookPreview> {
  const extension = path.extname(originalFilename).toLocaleLowerCase();
  let worksheets: ImportWorksheet[];
  if (extension === ".xlsx") {
    worksheets = await parseXlsxWorksheets(buffer);
  } else if (extension === ".xls") {
    worksheets = parseLegacyXlsWorksheets(buffer);
  } else {
    throw new AppError(400, "只支持 .xls 或 .xlsx 文件");
  }

  const sheets = worksheets.map(parsePurchaseSheet);
  return {
    originalFilename,
    sheetCount: sheets.length,
    sheets,
  };
}

async function parseXlsxWorksheets(buffer: Buffer) {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(Uint8Array.from(buffer).buffer);
  } catch {
    throw new AppError(
      400,
      "无法解析 Excel 文件，请确认文件是有效的 .xlsx 文件",
    );
  }
  return workbook.worksheets.map(excelJsWorksheet);
}

function parseLegacyXlsWorksheets(buffer: Buffer) {
  if (!hasLegacyXlsSignature(buffer)) {
    throw new AppError(
      400,
      "无法解析 Excel 文件，请确认文件是有效的 BIFF .xls 文件",
    );
  }

  let workbook: SheetJS.WorkBook;
  try {
    workbook = XLSX.read(buffer, {
      cellDates: true,
      cellFormula: true,
      cellText: true,
      codepage: 936,
      dense: false,
      nodim: true,
      UTC: true,
      WTF: false,
    });
  } catch {
    throw new AppError(
      400,
      "无法解析 Excel 文件，请确认 .xls 文件未损坏且没有密码保护",
    );
  }

  if (!workbook.SheetNames.length) {
    throw new AppError(400, "Excel 文件中没有可检查的工作表");
  }

  return workbook.SheetNames.map((sheetName, index) => {
    const hidden = Boolean(workbook.Workbook?.Sheets?.[index]?.Hidden);
    try {
      const worksheet = workbook.Sheets[sheetName];
      if (!worksheet) {
        return failedImportWorksheet(sheetName, hidden, "工作表无法解析");
      }
      return sheetJsWorksheet(sheetName, hidden, worksheet);
    } catch {
      return failedImportWorksheet(sheetName, hidden, "工作表无法解析");
    }
  });
}

function hasLegacyXlsSignature(buffer: Buffer) {
  if (
    buffer.length >= legacyOleSignature.length &&
    buffer.subarray(0, legacyOleSignature.length).equals(legacyOleSignature)
  ) {
    return true;
  }
  return buffer.length >= 4 && legacyBiffBofRecords.has(buffer.readUInt16LE(0));
}

function excelJsWorksheet(worksheet: ExcelJS.Worksheet): ImportWorksheet {
  return {
    name: worksheet.name,
    hidden: worksheet.state !== "visible",
    parseIssues: [],
    eachRow(callback) {
      worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        callback(excelJsRow(row), rowNumber);
      });
    },
    getRow(rowNumber) {
      return excelJsRow(worksheet.getRow(rowNumber));
    },
  };
}

function excelJsRow(row: ExcelJS.Row): ImportRow {
  return {
    getCell(columnNumber) {
      return excelJsCell(row.getCell(columnNumber));
    },
    eachCell(callback) {
      row.eachCell({ includeEmpty: false }, (cell, columnNumber) => {
        callback(excelJsCell(cell), columnNumber);
      });
    },
  };
}

function excelJsCell(cell: ExcelJS.Cell): ImportCell {
  const value =
    cell.type === ExcelJS.ValueType.Formula &&
    cell.value !== null &&
    typeof cell.value === "object"
      ? { ...cell.value, result: cell.result }
      : cell.value;
  return {
    value,
    text: cell.text,
    error: excelJsValueHasError(value as ExcelJS.CellValue),
  };
}

function excelJsValueHasError(value: ExcelJS.CellValue): boolean {
  if (value === null || value === undefined || typeof value !== "object")
    return false;
  if ("error" in value) return true;
  if ("result" in value) {
    if (value.result === undefined) return true;
    return excelJsValueHasError(value.result as ExcelJS.CellValue);
  }
  return false;
}

function sheetJsWorksheet(
  name: string,
  hidden: boolean,
  worksheet: SheetJS.WorkSheet,
): ImportWorksheet {
  const rows = new Map<number, Map<number, ImportCell>>();
  for (const [address, sourceCell] of Object.entries(worksheet)) {
    if (!sheetJsCellAddress.test(address) || !sourceCell) continue;
    const decoded = XLSX.utils.decode_cell(address);
    const rowNumber = decoded.r + 1;
    const columnNumber = decoded.c + 1;
    const row = rows.get(rowNumber) ?? new Map<number, ImportCell>();
    row.set(columnNumber, sheetJsCell(sourceCell));
    rows.set(rowNumber, row);
  }
  const rowNumbers = [...rows.keys()].sort((left, right) => left - right);

  return {
    name,
    hidden,
    parseIssues: [],
    eachRow(callback) {
      for (const rowNumber of rowNumbers) {
        callback(importRowFromCells(rows.get(rowNumber)), rowNumber);
      }
    },
    getRow(rowNumber) {
      return importRowFromCells(rows.get(rowNumber));
    },
  };
}

function sheetJsCell(cell: SheetJS.CellObject): ImportCell {
  const hasFormulaWithoutResult = Boolean(cell.f) && cell.v === undefined;
  return {
    value: cell.v,
    text:
      cell.w ??
      (cell.v instanceof Date
        ? cell.v.toISOString()
        : cell.v === null || cell.v === undefined
          ? ""
          : String(cell.v)),
    error: cell.t === "e" || hasFormulaWithoutResult,
  };
}

function importRowFromCells(cells?: Map<number, ImportCell>): ImportRow {
  return {
    getCell(columnNumber) {
      return cells?.get(columnNumber) ?? emptyImportCell;
    },
    eachCell(callback) {
      if (!cells) return;
      for (const [columnNumber, cell] of [...cells].sort(
        ([left], [right]) => left - right,
      )) {
        callback(cell, columnNumber);
      }
    },
  };
}

function failedImportWorksheet(
  name: string,
  hidden: boolean,
  message: string,
): ImportWorksheet {
  const emptyRow = importRowFromCells();
  return {
    name,
    hidden,
    parseIssues: [
      { rowNumber: null, column: null, message, severity: "error" },
    ],
    eachRow() {},
    getRow() {
      return emptyRow;
    },
  };
}

export async function previewPurchaseWorkbook(
  db: AppDatabase,
  buffer: Buffer,
  originalFilename: string,
): Promise<PurchaseWorkbookPreview> {
  const preview = await parsePurchaseWorkbook(buffer, originalFilename);
  await enrichSheetBusinessChecks(db, preview.sheets);
  markWorkbookDuplicates(preview.sheets);
  await markDatabaseDuplicates(db, preview.sheets);
  return preview;
}

function parsePurchaseSheet(worksheet: ImportWorksheet): PurchaseSheetPreview {
  const issues: PurchaseImportIssue[] = [...worksheet.parseIssues];
  const nonEmptyRows: number[] = [];
  worksheet.eachRow((row, rowNumber) => {
    if (!rowIsEmpty(row)) nonEmptyRows.push(rowNumber);
  });

  if (!nonEmptyRows.length) {
    const status = issues.some((issue) => issue.severity === "error")
      ? "invalid"
      : "empty";
    return createSheetPreview(worksheet, status, [], issues, null);
  }

  validateHeaders(worksheet, issues);
  const dataRowNumbers = nonEmptyRows.filter((rowNumber) => rowNumber > 1);
  if (dataRowNumbers.length > purchaseImportMaxRows) {
    issues.push({
      rowNumber: null,
      column: null,
      message: `单个工作表最多允许 ${purchaseImportMaxRows} 条数据`,
      severity: "error",
    });
  }

  const rows: PurchaseImportRow[] = [];
  for (const rowNumber of dataRowNumbers.slice(0, purchaseImportMaxRows)) {
    const parsed = parsePurchaseRow(worksheet.getRow(rowNumber), rowNumber);
    issues.push(...parsed.issues);
    if (parsed.row) rows.push(parsed.row);
  }
  validateItemRecyclingConsistency(rows, issues);

  const hasErrors = issues.some((issue) => issue.severity === "error");
  const status = hasErrors ? "invalid" : rows.length ? "ready" : "empty";
  const fingerprint = status === "ready" ? sheetFingerprint(rows) : null;
  return createSheetPreview(worksheet, status, rows, issues, fingerprint);
}

function createSheetPreview(
  worksheet: ImportWorksheet,
  status: PurchaseSheetPreview["status"],
  rows: PurchaseImportRow[],
  issues: PurchaseImportIssue[],
  fingerprint: string | null,
): PurchaseSheetPreview {
  return {
    sheetName: worksheet.name,
    hidden: worksheet.hidden,
    status,
    fingerprint,
    duplicateOfSheet: null,
    duplicateBatch: null,
    rows,
    issues,
    summary: summarizeRows(rows),
  };
}

function validateHeaders(
  worksheet: ImportWorksheet,
  issues: PurchaseImportIssue[],
) {
  const headerRow = worksheet.getRow(1);
  for (const [index, expected] of purchaseImportHeaders.entries()) {
    const actual = headerRow.getCell(index + 1).text.trim();
    if (actual !== expected) {
      issues.push({
        rowNumber: 1,
        column: expected,
        message: `第 ${index + 1} 列表头应为“${expected}”，当前为“${actual || "空"}”`,
        severity: "error",
      });
    }
  }

  headerRow.eachCell((cell, columnNumber) => {
    if (
      columnNumber > purchaseImportHeaders.length &&
      !cellValueIsBlank(cell.value)
    ) {
      issues.push({
        rowNumber: 1,
        column: null,
        message: "表头后存在额外列，请使用标准十一列表头",
        severity: "error",
      });
    }
  });
}

function parsePurchaseRow(
  row: ImportRow,
  rowNumber: number,
): { row: PurchaseImportRow | null; issues: PurchaseImportIssue[] } {
  const issues: PurchaseImportIssue[] = [];
  purchaseImportHeaders.forEach((column, index) => {
    if (row.getCell(index + 1).error) {
      issues.push({
        rowNumber,
        column,
        message: "单元格包含 Excel 错误值或公式没有可用的计算结果",
        severity: "error",
      });
    }
  });
  const purchasedAt = dateCell(row.getCell(1), rowNumber, "日期", issues);
  const category = requiredTextCell(
    row.getCell(2),
    rowNumber,
    "品种类别",
    255,
    issues,
  );
  const itemName = requiredTextCell(
    row.getCell(3),
    rowNumber,
    "名称",
    255,
    issues,
  );
  const sku =
    optionalTextCell(row.getCell(4), rowNumber, "规格型号", 255, issues) || "-";
  const unit = requiredTextCell(row.getCell(5), rowNumber, "单位", 64, issues);
  const quantity = numberCell(row.getCell(6), rowNumber, "数量", issues, {
    positive: true,
  });
  const unitPrice = numberCell(row.getCell(7), rowNumber, "单价", issues, {
    nonNegative: true,
  });
  const totalAmount = numberCell(row.getCell(8), rowNumber, "金额", issues, {
    nonNegative: true,
  });
  const notes = optionalTextCell(
    row.getCell(9),
    rowNumber,
    "备注",
    1_000,
    issues,
  );
  const supplierName = requiredTextCell(
    row.getCell(10),
    rowNumber,
    "供货商",
    255,
    issues,
  );
  const requiresRecycling = recyclingCell(row.getCell(11), rowNumber, issues);

  if (
    quantity !== null &&
    unitPrice !== null &&
    totalAmount !== null &&
    decimalDifferenceExceeds(
      multiplyDecimals(quantity.calculation, unitPrice.calculation),
      totalAmount.calculation,
      "0.01",
    )
  ) {
    issues.push({
      rowNumber,
      column: "金额",
      message: "金额与数量 × 单价不一致，允许误差不超过 0.01",
      severity: "error",
    });
  }

  if (
    issues.some((issue) => issue.severity === "error") ||
    purchasedAt === null ||
    category === null ||
    itemName === null ||
    sku === null ||
    unit === null ||
    quantity === null ||
    unitPrice === null ||
    totalAmount === null ||
    supplierName === null ||
    requiresRecycling === null
  ) {
    return { row: null, issues };
  }

  return {
    row: {
      rowNumber,
      purchasedAt,
      category,
      itemName,
      sku,
      unit,
      quantity: quantity.value,
      unitPrice: unitPrice.value,
      totalAmount: totalAmount.value,
      sourceQuantity: quantity.source,
      sourceUnitPrice: unitPrice.source,
      sourceTotalAmount: totalAmount.source,
      notes,
      supplierName,
      requiresRecycling,
    },
    issues,
  };
}

function requiredTextCell(
  cell: ImportCell,
  rowNumber: number,
  column: string,
  maxLength: number,
  issues: PurchaseImportIssue[],
) {
  const value = cell.text.trim();
  if (!value) {
    issues.push({
      rowNumber,
      column,
      message: `${column}不能为空`,
      severity: "error",
    });
    return null;
  }
  if (value.length > maxLength) {
    issues.push({
      rowNumber,
      column,
      message: `${column}不能超过 ${maxLength} 个字符`,
      severity: "error",
    });
    return null;
  }
  return value;
}

function optionalTextCell(
  cell: ImportCell,
  rowNumber: number,
  column: string,
  maxLength: number,
  issues: PurchaseImportIssue[],
) {
  const value = cell.text.trim();
  if (value.length > maxLength) {
    issues.push({
      rowNumber,
      column,
      message: `${column}不能超过 ${maxLength} 个字符`,
      severity: "error",
    });
  }
  return value.slice(0, maxLength);
}

function dateCell(
  cell: ImportCell,
  rowNumber: number,
  column: string,
  issues: PurchaseImportIssue[],
) {
  const scalar = scalarCellValue(cell.value);
  let normalized: string | null = null;
  if (scalar instanceof Date && !Number.isNaN(scalar.getTime())) {
    normalized = `${scalar.getUTCFullYear()}-${twoDigits(
      scalar.getUTCMonth() + 1,
    )}-${twoDigits(scalar.getUTCDate())}`;
  } else if (typeof scalar === "string") {
    const match = scalar.trim().match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
    if (match) {
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      const date = new Date(Date.UTC(year, month - 1, day));
      if (
        date.getUTCFullYear() === year &&
        date.getUTCMonth() + 1 === month &&
        date.getUTCDate() === day
      ) {
        normalized = `${year}-${twoDigits(month)}-${twoDigits(day)}`;
      }
    }
  }

  if (!normalized) {
    issues.push({
      rowNumber,
      column,
      message: "日期必须是有效的 Excel 日期、YYYY/M/D 或 YYYY-MM-DD",
      severity: "error",
    });
    return null;
  }
  if (normalized > formatBeijingDate()) {
    issues.push({
      rowNumber,
      column,
      message: "日期不能晚于今天",
      severity: "error",
    });
    return null;
  }
  return normalized;
}

function numberCell(
  cell: ImportCell,
  rowNumber: number,
  column: string,
  issues: PurchaseImportIssue[],
  options: {
    positive?: boolean;
    nonNegative?: boolean;
  },
) {
  const scalar = scalarCellValue(cell.value);
  const source =
    typeof scalar === "number" || typeof scalar === "string"
      ? canonicalDecimal(scalar)
      : null;
  if (source === null) {
    issues.push({
      rowNumber,
      column,
      message: `${column}必须是数字`,
      severity: "error",
    });
    return null;
  }
  const storageValue = roundDecimal(source, 30);
  if (options.positive && compareDecimals(storageValue, "0") <= 0) {
    issues.push({
      rowNumber,
      column,
      message: `${column}必须大于 0`,
      severity: "error",
    });
    return null;
  }
  if (options.nonNegative && compareDecimals(storageValue, "0") < 0) {
    issues.push({
      rowNumber,
      column,
      message: `${column}不能为负数`,
      severity: "error",
    });
    return null;
  }
  if (
    compareDecimals(storageValue, "1000000000000") >= 0 ||
    compareDecimals(storageValue, "-1000000000000") <= 0
  ) {
    issues.push({
      rowNumber,
      column,
      message: `${column}超出系统可保存范围`,
      severity: "error",
    });
    return null;
  }
  return {
    value: decimalToNumber(storageValue),
    source,
    calculation: storageValue,
  };
}

function recyclingCell(
  cell: ImportCell,
  rowNumber: number,
  issues: PurchaseImportIssue[],
) {
  const scalar = scalarCellValue(cell.value);
  if (scalar === 1 || scalar === "1") return true;
  if (scalar === 0 || scalar === "0") return false;
  const empty =
    scalar === null ||
    scalar === undefined ||
    (typeof scalar === "string" && scalar.trim() === "");
  issues.push({
    rowNumber,
    column: "回收属性",
    message: empty
      ? "回收属性必须填写 1（需要回收）或 0（无需回收）"
      : "回收属性只能填写 1（需要回收）或 0（无需回收）",
    severity: "error",
  });
  return null;
}

function scalarCellValue(value: unknown): unknown {
  if (value === null || value === undefined || value instanceof Date)
    return value;
  if (typeof value !== "object") return value;
  if ("result" in value) return scalarCellValue(value.result);
  if ("richText" in value && Array.isArray(value.richText)) {
    return value.richText
      .map((part) =>
        typeof part === "object" && part !== null && "text" in part
          ? String(part.text)
          : "",
      )
      .join("");
  }
  if ("text" in value && typeof value.text === "string") return value.text;
  return value;
}

function validateItemRecyclingConsistency(
  rows: PurchaseImportRow[],
  issues: PurchaseImportIssue[],
) {
  const requirements = new Map<string, { value: boolean; rowNumber: number }>();
  for (const row of rows) {
    const key = itemIdentityKey(row);
    const existing = requirements.get(key);
    if (existing && existing.value !== row.requiresRecycling) {
      issues.push({
        rowNumber: row.rowNumber,
        column: "回收属性",
        message: `与第 ${existing.rowNumber} 行的同一商品回收属性不一致`,
        severity: "error",
      });
    } else if (!existing) {
      requirements.set(key, {
        value: row.requiresRecycling,
        rowNumber: row.rowNumber,
      });
    }
  }
}

async function enrichSheetBusinessChecks(
  db: AppDatabase,
  sheets: PurchaseSheetPreview[],
) {
  const readySheets = sheets.filter((sheet) => sheet.status === "ready");
  if (!readySheets.length) return;
  const warehouseDepartmentId = await getWarehouseDepartmentId(db);
  const existingItems = await db.query<ExistingItemPreviewRow>(
    `
      SELECT
        i.category,
        i.name,
        i.sku,
        i.unit,
        i.requires_recycling AS requiresRecycling
      FROM items i
      WHERE i.department_id = ?
    `,
    [warehouseDepartmentId],
  );
  const itemMap = new Map(
    existingItems.map((item) => [
      itemIdentityKey({
        category: item.category,
        itemName: item.name,
        sku: item.sku,
        unit: item.unit,
      }),
      item,
    ]),
  );
  const supplierRows = await db.query<{ name: string }>(
    "SELECT name FROM suppliers",
  );
  const suppliers = new Set(
    supplierRows.map((row) => normalizedLookupText(row.name)),
  );

  for (const sheet of readySheets) {
    const distinctItems = new Map<string, PurchaseImportRow>();
    const distinctSuppliers = new Set<string>();
    for (const row of sheet.rows) {
      distinctItems.set(itemIdentityKey(row), row);
      distinctSuppliers.add(normalizedLookupText(row.supplierName));
    }

    let newItemCount = 0;
    for (const [key, row] of distinctItems) {
      const existing = itemMap.get(key);
      if (!existing) {
        newItemCount += 1;
        continue;
      }
      const currentRequiresRecycling = Boolean(
        Number(existing.requiresRecycling),
      );
      if (currentRequiresRecycling === row.requiresRecycling) continue;
      sheet.issues.push({
        rowNumber: row.rowNumber,
        column: "回收属性",
        message: currentRequiresRecycling
          ? "该商品在商品维护中设置为需要回收，请填写 1；如需修改，请前往商品维护"
          : "该商品在商品维护中设置为无需回收，请填写 0；如需修改，请前往商品维护",
        severity: "error",
      });
    }
    sheet.summary.newItemCount = newItemCount;
    sheet.summary.newSupplierCount = [...distinctSuppliers].filter(
      (name) => !suppliers.has(name),
    ).length;
    if (sheet.issues.some((issue) => issue.severity === "error")) {
      sheet.status = "invalid";
    }
  }
}

function markWorkbookDuplicates(sheets: PurchaseSheetPreview[]) {
  const firstByFingerprint = new Map<string, string>();
  for (const sheet of sheets) {
    if (sheet.status !== "ready" || !sheet.fingerprint) continue;
    const firstSheet = firstByFingerprint.get(sheet.fingerprint);
    if (!firstSheet) {
      firstByFingerprint.set(sheet.fingerprint, sheet.sheetName);
      continue;
    }
    sheet.status = "duplicate";
    sheet.duplicateOfSheet = firstSheet;
    sheet.issues.push({
      rowNumber: null,
      column: null,
      message: `内容与工作表“${firstSheet}”重复`,
      severity: "warning",
    });
  }
}

async function markDatabaseDuplicates(
  db: AppDatabase,
  sheets: PurchaseSheetPreview[],
) {
  const fingerprints = [
    ...new Set(
      sheets
        .filter((sheet) => sheet.status === "ready")
        .map((sheet) => sheet.fingerprint)
        .filter((value): value is string => Boolean(value)),
    ),
  ];
  if (!fingerprints.length) return;
  const placeholders = fingerprints.map(() => "?").join(", ");
  const batches = await db.query<ExistingBatchRow>(
    `
      SELECT id, fingerprint, original_filename, sheet_name, operator_name, created_at
      FROM purchase_import_batches
      WHERE fingerprint IN (${placeholders})
    `,
    fingerprints,
  );
  const batchesByFingerprint = new Map(
    batches.map((batch) => [batch.fingerprint, duplicateBatch(batch)]),
  );
  for (const sheet of sheets) {
    if (sheet.status !== "ready" || !sheet.fingerprint) continue;
    const batch = batchesByFingerprint.get(sheet.fingerprint);
    if (!batch) continue;
    sheet.status = "duplicate";
    sheet.duplicateBatch = batch;
    sheet.issues.push({
      rowNumber: null,
      column: null,
      message: `该工作表内容已于 ${batch.importedAt} 导入，批次号 ${batch.batchId}`,
      severity: "warning",
    });
  }
}

function duplicateBatch(row: ExistingBatchRow): PurchaseImportDuplicateBatch {
  return {
    batchId: Number(row.id),
    originalFilename: row.original_filename,
    sheetName: row.sheet_name,
    operatorName: row.operator_name,
    importedAt: utcToBeijing(row.created_at) ?? row.created_at,
  };
}

function summarizeRows(rows: PurchaseImportRow[]): PurchaseSheetSummary {
  const dates = rows.map((row) => row.purchasedAt).sort();
  const totalQuantity = addDecimals(
    rows.map((row) =>
      roundDecimal(row.sourceQuantity ?? String(row.quantity), 30),
    ),
  );
  const totalAmount = addDecimals(
    rows.map((row) =>
      roundDecimal(row.sourceTotalAmount ?? String(row.totalAmount), 30),
    ),
  );
  return {
    rowCount: rows.length,
    distinctItemCount: new Set(rows.map(itemIdentityKey)).size,
    categoryCount: new Set(rows.map((row) => row.category)).size,
    totalQuantity: decimalToNumber(totalQuantity),
    totalAmount: decimalToNumber(totalAmount),
    dateFrom: dates[0] ?? null,
    dateTo: dates.at(-1) ?? null,
    newItemCount: 0,
    newSupplierCount: 0,
  };
}

function sheetFingerprint(rows: PurchaseImportRow[]) {
  const normalizedRows = rows
    .map((row) =>
      JSON.stringify({
        purchasedAt: row.purchasedAt,
        category: row.category,
        itemName: row.itemName,
        sku: row.sku,
        unit: row.unit,
        quantity: fingerprintQuantity(row),
        unitPrice: fingerprintMoney(
          row.sourceUnitPrice ?? String(row.unitPrice),
        ),
        totalAmount: fingerprintMoney(
          row.sourceTotalAmount ?? String(row.totalAmount),
        ),
        notes: row.notes,
        supplierName: row.supplierName,
        requiresRecycling: row.requiresRecycling,
      }),
    )
    .sort();
  return createHash("sha256").update(normalizedRows.join("\n")).digest("hex");
}

function fingerprintQuantity(row: PurchaseImportRow) {
  const source = row.sourceQuantity ?? String(row.quantity);
  return decimalScale(source) === 0 ? decimalToNumber(source) : source;
}

function fingerprintMoney(source: string) {
  return decimalScale(source) <= 6
    ? decimalToNumber(source).toFixed(6)
    : source;
}

function itemIdentityKey(
  row: Pick<PurchaseImportRow, "category" | "itemName" | "sku" | "unit">,
) {
  return JSON.stringify(
    [row.category, row.itemName, row.sku, row.unit].map(normalizedLookupText),
  );
}

function normalizedLookupText(value: string) {
  return value.toLocaleLowerCase("zh-CN");
}

function rowIsEmpty(row: ImportRow) {
  let empty = true;
  row.eachCell((cell) => {
    if (cell.error || !cellValueIsBlank(cell.value)) empty = false;
  });
  return empty;
}

function cellValueIsBlank(value: unknown) {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim() === "";
  return false;
}

function twoDigits(value: number) {
  return String(value).padStart(2, "0");
}
