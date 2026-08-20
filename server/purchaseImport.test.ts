import { createRequire } from "node:module";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import type * as SheetJS from "xlsx";
import { parsePurchaseWorkbook, purchaseImportHeaders } from "./purchaseImport";

const require = createRequire(import.meta.url);
const XLSX = require("xlsx") as typeof SheetJS;

describe("purchase workbook parsing", () => {
  it("checks every visible, hidden, invalid, and empty worksheet", async () => {
    const workbook = new ExcelJS.Workbook();
    const valid = workbook.addWorksheet("正确表");
    addHeaders(valid);
    valid.addRow(validRow());

    const invalid = workbook.addWorksheet("错误表");
    invalid.addRow(["错误日期表头", ...purchaseImportHeaders.slice(1)]);
    invalid.addRow(validRow({ totalAmount: 99 }));

    workbook.addWorksheet("空表");
    const hidden = workbook.addWorksheet("隐藏表");
    hidden.state = "hidden";
    addHeaders(hidden);
    hidden.addRow(
      validRow({
        category: "隐藏类别",
        itemName: "隐藏商品",
        sku: "H-01",
      }),
    );

    const preview = await parsePurchaseWorkbook(
      await workbookBuffer(workbook),
      "多工作表.xlsx",
    );

    expect(preview.sheetCount).toBe(4);
    expect(preview.sheets.map((sheet) => sheet.sheetName)).toEqual([
      "正确表",
      "错误表",
      "空表",
      "隐藏表",
    ]);
    expect(preview.sheets[0]).toMatchObject({
      status: "ready",
      hidden: false,
      summary: { rowCount: 1, categoryCount: 1, totalQuantity: 2 },
    });
    expect(preview.sheets[1].status).toBe("invalid");
    expect(preview.sheets[1].issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ rowNumber: 1, column: "日期" }),
        expect.objectContaining({ rowNumber: 2, column: "金额" }),
      ]),
    );
    expect(preview.sheets[2]).toMatchObject({ status: "empty", rows: [] });
    expect(preview.sheets[3]).toMatchObject({
      status: "ready",
      hidden: true,
      summary: { rowCount: 1 },
    });
  });

  it.each(["biff2", "biff3", "biff4", "biff5"] as const)(
    "recognizes legacy %s workbooks and validates their sheets",
    async (bookType) => {
      const buffer = legacyWorkbookBuffer(bookType, [
        {
          name: "Data",
          rows: [
            [...purchaseImportHeaders],
            validRow({ purchasedAt: "2026-07-01" }),
          ],
        },
      ]);

      const preview = await parsePurchaseWorkbook(buffer, `${bookType}.xls`);

      expect(preview).toMatchObject({ sheetCount: 1 });
      expect(preview.sheets[0].status).toBe("invalid");
      expect(preview.sheets[0].issues).toContainEqual(
        expect.objectContaining({ rowNumber: 1, column: "日期" }),
      );
    },
  );

  it("parses BIFF8 workbooks with Chinese business values", async () => {
    const buffer = legacyWorkbookBuffer("biff8", [
      {
        name: "数据",
        rows: [
          [...purchaseImportHeaders],
          validRow({ purchasedAt: new Date(Date.UTC(2026, 6, 1)) }),
        ],
      },
    ]);

    const preview = await parsePurchaseWorkbook(buffer, "中文.xls");

    expect(preview.sheets[0]).toMatchObject({
      status: "ready",
      summary: { rowCount: 1, totalQuantity: 2, totalAmount: 20 },
    });
    expect(preview.sheets[0].rows[0]).toMatchObject({
      category: "五金类",
      itemName: "螺栓",
      supplierName: "测试供应商",
    });
  });

  it("checks visible, hidden, invalid, and empty BIFF8 worksheets independently", async () => {
    const buffer = legacyWorkbookBuffer("biff8", [
      {
        name: "正确表",
        rows: [
          [...purchaseImportHeaders],
          validRow({ purchasedAt: "2026-07-01" }),
        ],
      },
      {
        name: "错误表",
        rows: [
          [...purchaseImportHeaders],
          validRow({ purchasedAt: "2026-07-01", totalAmount: 99 }),
        ],
      },
      { name: "空表", rows: [] },
      {
        name: "隐藏表",
        hidden: true,
        rows: [
          [...purchaseImportHeaders],
          validRow({
            purchasedAt: "2026-07-01",
            itemName: "隐藏商品",
            sku: "H-01",
          }),
        ],
      },
    ]);

    const preview = await parsePurchaseWorkbook(buffer, "多工作表.xls");

    expect(
      preview.sheets.map(({ status, hidden }) => ({ status, hidden })),
    ).toEqual([
      { status: "ready", hidden: false },
      { status: "invalid", hidden: false },
      { status: "empty", hidden: false },
      { status: "ready", hidden: true },
    ]);
    expect(preview.sheets[1].issues).toContainEqual(
      expect.objectContaining({ rowNumber: 2, column: "金额" }),
    );
  });

  it("uses cached formula values and rejects Excel error cells", async () => {
    const workbook = XLSX.utils.book_new();
    const worksheet = XLSX.utils.aoa_to_sheet([
      [...purchaseImportHeaders],
      validRow({ purchasedAt: "2026-07-01" }),
      validRow({
        purchasedAt: "2026-07-01",
        itemName: "错误商品",
        sku: "ERR-01",
      }),
    ]);
    worksheet.G2 = { t: "n", f: "5+5", v: 10 };
    worksheet.G3 = { t: "e", v: 0x0f, w: "#VALUE!" };
    XLSX.utils.book_append_sheet(workbook, worksheet, "公式");

    const preview = await parsePurchaseWorkbook(
      Buffer.from(XLSX.write(workbook, { type: "buffer", bookType: "biff8" })),
      "公式.xls",
    );

    expect(preview.sheets[0].status).toBe("invalid");
    expect(preview.sheets[0].rows[0].unitPrice).toBe(10);
    expect(preview.sheets[0].issues).toContainEqual(
      expect.objectContaining({
        rowNumber: 3,
        column: "单价",
        message: expect.stringContaining("Excel 错误值"),
      }),
    );
  });

  it("accepts fractional high-precision values and fills an empty sku", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("高精度");
    addHeaders(sheet);
    sheet.addRow(
      validRow({
        sku: "",
        quantity: "1.23456789",
        unitPrice: "2",
        totalAmount: "2.46913578",
      }),
    );

    const preview = await parsePurchaseWorkbook(
      await workbookBuffer(workbook),
      "高精度.xlsx",
    );

    expect(preview.sheets[0].status).toBe("ready");
    expect(preview.sheets[0].rows[0]).toMatchObject({
      sku: "-",
      quantity: 1.23456789,
      unitPrice: 2,
      totalAmount: 2.46913578,
      sourceQuantity: "1.23456789",
      sourceUnitPrice: "2",
      sourceTotalAmount: "2.46913578",
    });
  });

  it("accepts rows whose unit price and total amount are both zero", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("零价采购");
    addHeaders(sheet);
    sheet.addRow(
      validRow({
        itemName: "批量零价商品",
        sku: "FREE-BATCH-01",
        quantity: 3,
        unitPrice: 0,
        totalAmount: 0,
      }),
    );
    sheet.getCell("H2").value = { formula: "G2*F2", result: 0 };

    const preview = await parsePurchaseWorkbook(
      await workbookBuffer(workbook),
      "零价采购.xlsx",
    );

    expect(preview.sheets[0]).toMatchObject({
      status: "ready",
      issues: [],
      summary: { rowCount: 1, totalQuantity: 3, totalAmount: 0 },
      rows: [
        {
          itemName: "批量零价商品",
          quantity: 3,
          unitPrice: 0,
          totalAmount: 0,
          sourceUnitPrice: "0",
          sourceTotalAmount: "0",
        },
      ],
    });
  });

  it("rejects xlsx formulas without a cached result", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("未计算公式");
    addHeaders(sheet);
    sheet.addRow(validRow({ unitPrice: 0, totalAmount: 0 }));
    sheet.getCell("H2").value = { formula: "G2*F2" };

    const preview = await parsePurchaseWorkbook(
      await workbookBuffer(workbook),
      "未计算公式.xlsx",
    );

    expect(preview.sheets[0].status).toBe("invalid");
    expect(preview.sheets[0].issues).toContainEqual(
      expect.objectContaining({
        rowNumber: 2,
        column: "金额",
        message: expect.stringContaining("公式没有可用的计算结果"),
      }),
    );
  });

  it("keeps source precision beyond 30 places and rejects values that round to zero", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("计算精度");
    addHeaders(sheet);
    sheet.addRow(
      validRow({
        itemName: "高精度商品",
        quantity: "0.1234567890123456789012345678906",
        unitPrice: "1",
        totalAmount: "0.1234567890123456789012345678906",
      }),
    );
    sheet.addRow(
      validRow({
        itemName: "过小商品",
        sku: "TINY",
        quantity: "0.0000000000000000000000000000004",
        unitPrice: "1",
        totalAmount: "0.0000000000000000000000000000004",
      }),
    );

    const preview = await parsePurchaseWorkbook(
      await workbookBuffer(workbook),
      "计算精度.xlsx",
    );

    expect(preview.sheets[0].rows[0].sourceQuantity).toBe(
      "0.1234567890123456789012345678906",
    );
    expect(preview.sheets[0].issues).toContainEqual(
      expect.objectContaining({ rowNumber: 3, column: "数量" }),
    );
  });

  it("validates required values, dates, numeric ranges, and recycling", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("校验");
    addHeaders(sheet);
    sheet.addRow(
      validRow({
        purchasedAt: "2099-01-01",
        category: "",
        quantity: 0,
        unitPrice: -1,
        totalAmount: 0,
        supplierName: "",
        requiresRecycling: "是",
      }),
    );

    const preview = await parsePurchaseWorkbook(
      await workbookBuffer(workbook),
      "错误.xlsx",
    );
    const issueColumns = preview.sheets[0].issues.map((issue) => issue.column);

    expect(preview.sheets[0].status).toBe("invalid");
    expect(issueColumns).toEqual(
      expect.arrayContaining([
        "日期",
        "品种类别",
        "数量",
        "单价",
        "供货商",
        "回收属性",
      ]),
    );
  });

  it("requires every row to provide a recycling attribute", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("回收属性必填");
    addHeaders(sheet);
    sheet.addRow(validRow({ requiresRecycling: "" }));

    const preview = await parsePurchaseWorkbook(
      await workbookBuffer(workbook),
      "回收属性必填.xlsx",
    );

    expect(preview.sheets[0].status).toBe("invalid");
    expect(preview.sheets[0].issues).toContainEqual(
      expect.objectContaining({
        rowNumber: 2,
        column: "回收属性",
        message: "回收属性必须填写 1（需要回收）或 0（无需回收）",
      }),
    );
  });

  it("rejects inconsistent recycling attributes for the same item", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("回收属性");
    addHeaders(sheet);
    sheet.addRow(validRow({ requiresRecycling: 1 }));
    sheet.addRow(validRow({ requiresRecycling: 0 }));

    const preview = await parsePurchaseWorkbook(
      await workbookBuffer(workbook),
      "回收属性.xlsx",
    );

    expect(preview.sheets[0].status).toBe("invalid");
    expect(preview.sheets[0].issues).toContainEqual(
      expect.objectContaining({
        rowNumber: 3,
        column: "回收属性",
        message: expect.stringContaining("第 2 行"),
      }),
    );
  });

  it("creates an order-independent fingerprint that includes business fields", async () => {
    const first = await workbookWithRows([
      validRow(),
      validRow({ itemName: "螺母", sku: "LM-01", totalAmount: 20 }),
    ]);
    const reordered = await workbookWithRows([
      validRow({ itemName: "螺母", sku: "LM-01", totalAmount: 20 }),
      validRow(),
    ]);
    const changedCategory = await workbookWithRows([
      validRow(),
      validRow({
        category: "不同类别",
        itemName: "螺母",
        sku: "LM-01",
        totalAmount: 20,
      }),
    ]);

    const [firstPreview, reorderedPreview, changedPreview] = await Promise.all([
      parsePurchaseWorkbook(first, "一.xlsx"),
      parsePurchaseWorkbook(reordered, "二.xlsx"),
      parsePurchaseWorkbook(changedCategory, "三.xlsx"),
    ]);

    expect(firstPreview.sheets[0].fingerprint).toBe(
      reorderedPreview.sheets[0].fingerprint,
    );
    expect(changedPreview.sheets[0].fingerprint).not.toBe(
      firstPreview.sheets[0].fingerprint,
    );
  });

  it("keeps legacy fingerprints stable and distinguishes full high-precision values", async () => {
    const legacyNumeric = await workbookWithRows([validRow()]);
    const legacyText = await workbookWithRows([
      validRow({
        quantity: "2.000000",
        unitPrice: "10.000000",
        totalAmount: "20.000000",
      }),
    ]);
    const highPrecisionA = await workbookWithRows([
      validRow({
        quantity: "1.0000000000000000000000000000003",
        unitPrice: "1",
        totalAmount: "1.0000000000000000000000000000003",
      }),
    ]);
    const highPrecisionB = await workbookWithRows([
      validRow({
        quantity: "1.0000000000000000000000000000004",
        unitPrice: "1",
        totalAmount: "1.0000000000000000000000000000004",
      }),
    ]);

    const [numericPreview, textPreview, highPreviewA, highPreviewB] =
      await Promise.all([
        parsePurchaseWorkbook(legacyNumeric, "旧数值.xlsx"),
        parsePurchaseWorkbook(legacyText, "旧文本.xlsx"),
        parsePurchaseWorkbook(highPrecisionA, "高精度甲.xlsx"),
        parsePurchaseWorkbook(highPrecisionB, "高精度乙.xlsx"),
      ]);

    expect(numericPreview.sheets[0].fingerprint).toBe(
      textPreview.sheets[0].fingerprint,
    );
    expect(highPreviewA.sheets[0].fingerprint).not.toBe(
      highPreviewB.sheets[0].fingerprint,
    );
  });

  it("creates the same fingerprint for equivalent XLS and XLSX content", async () => {
    const rows = [
      validRow({ purchasedAt: "2026-07-01" }),
      validRow({
        purchasedAt: "2026-07-02",
        itemName: "螺母",
        sku: "LM-01",
        totalAmount: 20,
      }),
    ];
    const xlsx = await workbookWithRows(rows);
    const xls = legacyWorkbookBuffer("biff8", [
      { name: "Legacy", rows: [[...purchaseImportHeaders], ...rows] },
    ]);

    const [xlsxPreview, xlsPreview] = await Promise.all([
      parsePurchaseWorkbook(xlsx, "同内容.xlsx"),
      parsePurchaseWorkbook(xls, "同内容.xls"),
    ]);

    expect(xlsPreview.sheets[0].fingerprint).toBe(
      xlsxPreview.sheets[0].fingerprint,
    );
  });

  it("marks only the oversized worksheet invalid", async () => {
    const workbook = new ExcelJS.Workbook();
    const oversized = workbook.addWorksheet("超限表");
    addHeaders(oversized);
    for (let index = 0; index < 5_001; index += 1) {
      oversized.addRow(
        validRow({ itemName: `超限商品${index}`, sku: `MAX-${index}` }),
      );
    }
    const valid = workbook.addWorksheet("仍可导入");
    addHeaders(valid);
    valid.addRow(validRow({ itemName: "独立商品", sku: "OK-01" }));

    const preview = await parsePurchaseWorkbook(
      await workbookBuffer(workbook),
      "超限.xlsx",
    );

    expect(preview.sheets[0].status).toBe("invalid");
    expect(preview.sheets[0].issues).toContainEqual(
      expect.objectContaining({ message: expect.stringContaining("5000") }),
    );
    expect(preview.sheets[1].status).toBe("ready");
  });

  it("rejects a damaged workbook as a whole", async () => {
    await expect(
      parsePurchaseWorkbook(Buffer.from("not an xlsx file"), "损坏.xlsx"),
    ).rejects.toThrow("无法解析 Excel 文件");
  });

  it.each([
    Buffer.from("日期,名称\n2026-07-01,伪装 CSV"),
    Buffer.from("<html><table><tr><td>伪装 HTML</td></tr></table></html>"),
    Buffer.from('<?xml version="1.0"?><Workbook />'),
  ])("rejects text formats renamed to XLS", async (buffer) => {
    await expect(parsePurchaseWorkbook(buffer, "伪装.xls")).rejects.toThrow(
      "有效的 BIFF .xls 文件",
    );
  });
});

function addHeaders(sheet: ExcelJS.Worksheet) {
  sheet.addRow([...purchaseImportHeaders]);
}

function validRow(
  overrides: Partial<{
    purchasedAt: Date | string;
    category: string;
    itemName: string;
    sku: string;
    unit: string;
    quantity: number | string;
    unitPrice: number | string;
    totalAmount: number | string;
    notes: string;
    supplierName: string;
    requiresRecycling: number | string;
  }> = {},
) {
  const row = {
    purchasedAt: new Date(Date.UTC(2026, 6, 1)) as Date | string,
    category: "五金类",
    itemName: "螺栓",
    sku: "M8",
    unit: "个",
    quantity: 2 as number | string,
    unitPrice: 10 as number | string,
    totalAmount: 20,
    notes: "测试",
    supplierName: "测试供应商",
    requiresRecycling: 0 as number | string,
    ...overrides,
  };
  return [
    row.purchasedAt,
    row.category,
    row.itemName,
    row.sku,
    row.unit,
    row.quantity,
    row.unitPrice,
    row.totalAmount,
    row.notes,
    row.supplierName,
    row.requiresRecycling,
  ];
}

async function workbookWithRows(rows: Array<Array<Date | string | number>>) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("数据");
  addHeaders(sheet);
  rows.forEach((row) => sheet.addRow(row));
  return workbookBuffer(workbook);
}

async function workbookBuffer(workbook: ExcelJS.Workbook) {
  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

function legacyWorkbookBuffer(
  bookType: "biff2" | "biff3" | "biff4" | "biff5" | "biff8",
  sheets: Array<{
    name: string;
    rows: Array<Array<Date | string | number>>;
    hidden?: boolean;
  }>,
) {
  const workbook = XLSX.utils.book_new();
  sheets.forEach((sheet) => {
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.aoa_to_sheet(sheet.rows),
      sheet.name,
    );
  });
  workbook.Workbook = {
    ...workbook.Workbook,
    Sheets: sheets.map((sheet) => ({ Hidden: sheet.hidden ? 1 : 0 })),
  };
  return Buffer.from(
    XLSX.write(workbook, {
      type: "buffer",
      bookType: bookType as SheetJS.BookType,
      codepage: 936,
    }),
  );
}
