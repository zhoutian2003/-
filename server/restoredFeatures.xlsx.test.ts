import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import {
  createXlsxWorkbookBuffer,
  rawMaterialReceiptColumns,
  rawMaterialReceiptExportData,
  rawMaterialReceiptExportRows,
  supplierPurchaseColumns,
  supplierPurchaseExportRows,
} from "./xlsx";
import type { WorksheetColumn, WorksheetRow } from "./xlsx";

describe("restored feature xlsx helpers", () => {
  it("builds supplier purchase rows with exact source decimals and a subtotal", async () => {
    expect(supplierPurchaseColumns.map((column) => column.header)).toEqual([
      "日期",
      "名称",
      "型号",
      "单位",
      "数量",
      "单价",
      "金额",
      "备注",
    ]);

    const rows = supplierPurchaseExportRows([
      {
        id: 1,
        supplierName: "供应商A",
        purchasedAt: "2026-07-08T10:00:00",
        itemName: "扳手",
        sku: "B-1",
        unit: "把",
        quantity: 2,
        unitPrice: 5,
        amount: 10,
        sourceQuantity: "2.12345678",
        sourceUnitPrice: "4.987654321",
        sourceAmount: "10.5912208366599",
        notes: "加急",
      },
      {
        id: 2,
        supplierName: "供应商A",
        purchasedAt: "2026-07-09T10:00:00",
        itemName: "钳子",
        sku: "",
        unit: "把",
        quantity: 1,
        unitPrice: null,
        amount: null,
        notes: "",
      },
    ]);

    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      purchasedAt: "2026-07-08",
      itemName: "扳手",
      quantity: { kind: "precise-number", value: "2.12345678" },
      amount: { kind: "precise-number", value: "10.5912208366599" },
    });
    expect(rows[1]).toMatchObject({
      quantity: { kind: "precise-number", value: "1" },
      unitPrice: null,
      amount: null,
    });
    expect(rows[2]).toMatchObject({
      itemName: "合计",
      amount: { kind: "precise-number", value: "10.5912208366599" },
      notes: "其中 1 条金额缺失",
    });

    const buffer = createXlsxWorkbookBuffer([
      { name: "采购", columns: supplierPurchaseColumns, rows },
    ]);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Uint8Array.from(buffer).buffer);
    expect(workbook.worksheets[0].getCell("E2").type).toBe(
      ExcelJS.ValueType.Number,
    );
    expect(workbook.worksheets[0].getCell("E2").value).toBeCloseTo(2.12345678);
    expect(workbook.worksheets[0].getCell("E2").numFmt).toBe("#,##0.00");
    expect(workbook.worksheets[0].getCell("G2").numFmt).toBe("#,##0.00");
  });

  it("uses two-decimal defaults and includes raw-material precision formats", async () => {
    const numericTypes: NonNullable<WorksheetColumn["type"]>[] = [
      "number",
      "currency",
      "signedNumber",
      "decimal3",
      "preciseNumber",
      "preciseCurrency",
      "preciseSignedNumber",
    ];
    const columns: WorksheetColumn[] = numericTypes.map((type) => ({
      header: type,
      key: type,
      width: 18,
      type,
    }));
    const numericRow = Object.fromEntries(
      numericTypes.map((type) => [
        type,
        type.startsWith("precise")
          ? { kind: "precise-number", value: "1234.567890123" }
          : -1234.567,
      ]),
    ) as WorksheetRow;
    const emptyRow = Object.fromEntries(
      numericTypes.map((type) => [type, null]),
    ) as WorksheetRow;
    const buffer = createXlsxWorkbookBuffer([
      { name: "数字格式", columns, rows: [numericRow, emptyRow] },
    ]);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Uint8Array.from(buffer).buffer);
    const worksheet = workbook.worksheets[0];

    for (
      let columnIndex = 1;
      columnIndex <= numericTypes.length;
      columnIndex += 1
    ) {
      const numericCell = worksheet.getCell(2, columnIndex);
      expect(numericCell.type).toBe(ExcelJS.ValueType.Number);
      expect(numericCell.numFmt).toBe("#,##0.00");
      expect(worksheet.getCell(3, columnIndex).value).toBe("-");
    }

    const workbookText = buffer.toString("utf8");
    expect(workbookText).toContain('<numFmts count="7">');
    for (let numFmtId = 164; numFmtId <= 170; numFmtId += 1) {
      expect(workbookText).toContain(`numFmtId="${numFmtId}"`);
    }
  });

  it("creates multiple worksheets with safe unique names", () => {
    const workbookBuffer = createXlsxWorkbookBuffer([
      { name: "供应商/甲", columns: supplierPurchaseColumns, rows: [] },
      { name: "供应商/甲", columns: supplierPurchaseColumns, rows: [] },
    ]);
    const workbook = workbookBuffer.toString("utf8");

    expect(workbook).toContain("xl/worksheets/sheet2.xml");
    expect(workbook).toContain('name="供应商_甲"');
    expect(workbook).toContain('name="供应商_甲 (2)"');
    expect(workbook).toContain('Id="rId3"');
  });

  it("exports nested raw material receipts and preserves per-cell weight precision", async () => {
    expect(rawMaterialReceiptColumns.map((column) => column.header)).toEqual([
      "日期",
      "车牌号",
      "名称",
      "型号规格",
      "单位",
      "数量",
      "开单重量",
      "单价",
      "金额",
      "过磅重量",
      "下差",
      "供货单位",
    ]);

    const receipt = {
      id: 8,
      receiptDate: "2026-07-17",
      vehicleNumber: "渝A12345",
      groups: [
        {
          name: "Q235钢板",
          documentWeight: 2.5,
          documentWeightScale: 3,
          unitPrice: 4000,
          amount: 10000,
          weighbridgeWeight: 2.48,
          weighbridgeWeightScale: 6,
          weightDifference: -0.02,
          weightDifferenceScale: 6,
          supplierName: "供应商甲",
          lines: [
            { specification: "10mm", unit: "张", quantity: 4 },
            { specification: "12mm", unit: "张", quantity: 2 },
          ],
        },
      ],
    };
    expect(rawMaterialReceiptExportRows([receipt])[0]).toEqual({
      receiptDate: "2026-07-17",
      vehicleNumber: "渝A12345",
      name: "Q235钢板",
      specification: "10mm",
      unit: "张",
      quantity: 4,
      documentWeight: { kind: "precise-number", value: "2.5", scale: 3 },
      unitPrice: 4000,
      amount: 10000,
      weighbridgeWeight: {
        kind: "precise-number",
        value: "2.48",
        scale: 6,
      },
      weightDifference: {
        kind: "precise-number",
        value: "-0.02",
        scale: 6,
      },
      supplierName: "供应商甲",
    });

    const data = rawMaterialReceiptExportData([receipt]);
    expect(data.rows).toHaveLength(2);
    expect(data.merges).toEqual(
      expect.arrayContaining([
        { startRow: 2, endRow: 3, startColumn: 1, endColumn: 1 },
        { startRow: 2, endRow: 3, startColumn: 6, endColumn: 6 },
      ]),
    );
    const workbookBuffer = createXlsxWorkbookBuffer([
      {
        name: "原材料",
        columns: rawMaterialReceiptColumns,
        rows: data.rows,
        merges: data.merges,
      },
    ]);
    const workbook = workbookBuffer.toString("utf8");
    expect(workbook).not.toContain("入库编号");
    expect(workbook).toContain('<mergeCell ref="B2:B3"/>');
    expect(workbook).toContain('<mergeCell ref="G2:G3"/>');
    expect(workbook).toContain(
      '<left style="thin"><color rgb="FF000000"/></left>',
    );
    expect(workbook).toContain('borderId="1"');
    expect(workbook.indexOf("<autoFilter")).toBeGreaterThan(-1);
    expect(workbook.indexOf("<mergeCells")).toBeGreaterThan(
      workbook.indexOf("<autoFilter"),
    );
    const parsedWorkbook = new ExcelJS.Workbook();
    await parsedWorkbook.xlsx.load(Uint8Array.from(workbookBuffer).buffer);
    expect(parsedWorkbook.worksheets[0].getCell("G2").numFmt).toBe("0.000");
    expect(parsedWorkbook.worksheets[0].getCell("J2").numFmt).toBe("0.000000");
    expect(parsedWorkbook.worksheets[0].getCell("K2").numFmt).toBe("0.000000");
  });
});
