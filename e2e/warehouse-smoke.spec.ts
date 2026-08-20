import { createRequire } from "node:module";
import { expect, test, type Page } from "@playwright/test";
import ExcelJS from "exceljs";
import type * as SheetJS from "xlsx";

const require = createRequire(import.meta.url);
const XLSX = require("xlsx") as typeof SheetJS;

async function waitForApi(page: Page) {
  await expect
    .poll(
      async () => {
        try {
          return (await page.request.get("/api/health")).status();
        } catch {
          return 0;
        }
      },
      { timeout: 60_000 },
    )
    .toBe(200);
}

async function createWarehousePurchase(page: Page, supplierName: string) {
  const login = await page.request.post("/api/auth/token", {
    data: { username: "warehouse", password: "warehouse123" },
  });
  expect(login.status()).toBe(200);
  const { accessToken } = (await login.json()) as { accessToken: string };

  const itemName = `供应商报表测试-${Date.now()}`;
  const purchasedAt = new Date().toISOString().slice(0, 10);
  const inbound = await page.request.post("/api/inbound/manual", {
    headers: { Authorization: `Bearer ${accessToken}` },
    data: {
      itemName,
      sku: "E2E-REPORT",
      category: "耗材类",
      unit: "件",
      quantity: 2,
      supplierName,
      totalAmount: 6,
      purchasedAt,
      requiresRecycling: false,
    },
  });
  expect(inbound.status()).toBe(201);
  return {
    itemName,
    purchasedAt,
    movement: (await inbound.json()) as { itemId: number },
  };
}

async function createRawMaterialReceipt(
  page: Page,
  name: string,
  supplierName = "端到端原材料供应商",
) {
  const login = await page.request.post("/api/auth/token", {
    data: { username: "warehouse", password: "warehouse123" },
  });
  expect(login.status()).toBe(200);
  const { accessToken } = (await login.json()) as { accessToken: string };
  const vehicleNumber = `E2E-${Date.now()}`;

  const receipt = await page.request.post("/api/raw-material-receipts", {
    headers: { Authorization: `Bearer ${accessToken}` },
    data: {
      receiptDate: new Date().toISOString().slice(0, 10),
      vehicleNumber,
      groups: [
        {
          name,
          supplierName,
          documentWeight: 2.5,
          unitPrice: 4000,
          weighbridgeWeight: 2.48,
          lines: [{ specification: "10mm", unit: "张", quantity: 4 }],
        },
      ],
    },
  });
  expect(receipt.status()).toBe(201);
  return { vehicleNumber };
}

test("warehouse user can sign in and register an inbound item", async ({
  page,
}) => {
  await page.goto("/");
  await waitForApi(page);
  await page.getByLabel("用户名").fill("warehouse");
  await page.getByLabel("密码", { exact: true }).fill("warehouse123");
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page.getByRole("heading", { name: "普通库存" })).toBeVisible();
  await expect(page.getByRole("button", { name: "成品制作" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "成品库存" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "成品发货" })).toHaveCount(0);

  const uniqueName = `端到端测试-${Date.now()}`;
  const accessToken = await page.evaluate(() =>
    sessionStorage.getItem("warehouse_access_token"),
  );
  if (!accessToken) throw new Error("登录后未找到当前标签页的访问令牌");
  const authHeaders = { Authorization: `Bearer ${accessToken}` };

  const inbound = await page.request.post("/api/inbound/manual", {
    headers: authHeaders,
    data: {
      itemName: uniqueName,
      sku: "E2E",
      category: "耗材类",
      unit: "件",
      quantity: 1,
      supplierName: "端到端测试供应商",
      totalAmount: 1,
      requiresRecycling: false,
    },
  });
  expect(inbound.status()).toBe(201);

  const inventory = await page.request.get("/api/inventory", {
    headers: authHeaders,
  });
  expect(inventory.status()).toBe(200);
  expect(await inventory.json()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: uniqueName, stock: 1 }),
    ]),
  );
});

test("warehouse user can modify an unused recent purchase inbound", async ({
  page,
}) => {
  test.slow();
  await page.goto("/");
  await waitForApi(page);
  await page.getByLabel("用户名").fill("warehouse");
  await page.getByLabel("密码", { exact: true }).fill("warehouse123");
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page.getByRole("heading", { name: "普通库存" })).toBeVisible();
  const accessToken = await page.evaluate(() =>
    sessionStorage.getItem("warehouse_access_token"),
  );
  if (!accessToken) throw new Error("登录后未找到当前标签页的访问令牌");
  const authHeaders = { Authorization: `Bearer ${accessToken}` };
  const originalName = `采购修改端到端-${Date.now()}`;
  const correctedName = `${originalName}-已修正`;
  const purchasedAt = new Date().toISOString().slice(0, 10);
  const inbound = await page.request.post("/api/inbound/manual", {
    headers: authHeaders,
    data: {
      itemName: originalName,
      sku: "E2E-EDIT-OLD",
      category: "耗材类",
      unit: "件",
      quantity: 2,
      unitPrice: 3,
      supplierName: "采购修改端到端原供应商",
      totalAmount: 6,
      purchasedAt,
      requiresRecycling: false,
      notes: "修改前备注",
    },
  });
  expect(inbound.status()).toBe(201);
  const movement = (await inbound.json()) as { id: number; itemId: number };

  await page.getByRole("button", { name: "采购入库" }).click();
  const recentTable = page.getByRole("table", {
    name: "库房近 7 天入库登记",
  });
  const originalRow = recentTable
    .getByRole("row")
    .filter({ hasText: originalName });
  await expect(originalRow).toBeVisible();
  await originalRow
    .getByRole("button", { name: `修改 ${originalName}` })
    .click();

  const dialog = page.getByRole("dialog", { name: "修改采购入库" });
  await expect(dialog).toContainText("登记人 库房");
  await expect(dialog.getByText("创建记录")).toBeVisible();
  await dialog.getByRole("combobox", { name: "商品" }).fill(correctedName);
  await dialog.getByLabel("规格").fill("E2E-EDIT-NEW");
  await dialog.getByLabel("数量").fill("3");
  await dialog.getByLabel("单价").fill("4");
  await dialog
    .getByRole("combobox", { name: "供应商" })
    .fill("采购修改端到端新供应商");
  await dialog.getByLabel("备注").fill("修改后备注");
  await dialog.getByLabel("修改原因").fill("端到端验证录入纠错");
  page.once("dialog", (confirmation) => confirmation.accept());
  await dialog.getByRole("button", { name: "保存修改" }).click();

  await expect(page.getByText("采购入库记录已修改")).toBeVisible();
  await expect(
    recentTable.getByRole("row").filter({ hasText: correctedName }),
  ).toBeVisible();
  const inventory = await page.request.get("/api/inventory", {
    headers: authHeaders,
  });
  expect(await inventory.json()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: correctedName, stock: 3 }),
    ]),
  );
  const items = await page.request.get("/api/items", { headers: authHeaders });
  expect(await items.json()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: originalName }),
      expect.objectContaining({ name: correctedName }),
    ]),
  );
  const history = await page.request.get(
    `/api/inbound/${movement.id}/history`,
    { headers: authHeaders },
  );
  expect(history.status()).toBe(200);
  expect(await history.json()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        action: "update",
        changeReason: "端到端验证录入纠错",
      }),
    ]),
  );
});

test("manual inbound suggestions use the input typography", async ({
  page,
}) => {
  await page.goto("/");
  await waitForApi(page);
  const supplierName = `候选字体测试供应商-${Date.now()}`;
  await createWarehousePurchase(page, supplierName);

  await page.getByLabel("用户名").fill("warehouse");
  await page.getByLabel("密码", { exact: true }).fill("warehouse123");
  await page.getByRole("button", { name: "登录" }).click();
  await page.getByRole("button", { name: "采购入库" }).click();

  const supplierInput = page.getByRole("combobox", { name: "供应商" });
  await supplierInput.fill(supplierName);
  const supplierOption = page.getByRole("option", {
    name: supplierName,
    exact: true,
  });
  await expect(supplierOption).toBeVisible();

  const inputTypography = await supplierInput.evaluate((element) => {
    const style = window.getComputedStyle(element);
    return { fontFamily: style.fontFamily, fontSize: style.fontSize };
  });
  const optionTypography = await supplierOption.evaluate((element) => {
    const style = window.getComputedStyle(element);
    return {
      fontFamily: style.fontFamily,
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
    };
  });

  expect(optionTypography.fontFamily).toBe(inputTypography.fontFamily);
  expect(optionTypography.fontSize).toBe(inputTypography.fontSize);
  expect(optionTypography.fontWeight).toBe("400");
});

test("warehouse can view and export one supplier across purchase and raw-material tables", async ({
  page,
}) => {
  await page.goto("/");
  await waitForApi(page);
  const supplierName = `端到端报表供应商-${Date.now()}`;
  const rawMaterialName = `端到端供应商原材料-${Date.now()}`;
  const { purchasedAt } = await createWarehousePurchase(page, supplierName);
  await createRawMaterialReceipt(page, rawMaterialName, supplierName);

  await page.getByLabel("用户名").fill("warehouse");
  await page.getByLabel("密码", { exact: true }).fill("warehouse123");
  await page.getByRole("button", { name: "登录" }).click();

  await page.getByRole("button", { name: "供应商管理" }).click();
  await expect(page.getByRole("heading", { name: "供应商管理" })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "供应商采购与原材料统计" }),
  ).toBeVisible();
  const currentYear = purchasedAt.slice(0, 4);
  const currentMonth = purchasedAt.slice(5, 7);
  await page.getByRole("button", { name: "年份", exact: true }).click();
  await page
    .locator("label.inventoryFilterOption")
    .filter({ hasText: `${currentYear}年` })
    .click();
  await page.getByRole("button", { name: "月份", exact: true }).click();
  await page
    .locator("label.inventoryFilterOption")
    .filter({ hasText: `${currentMonth}月` })
    .click();
  for (const filterName of ["辅料供应商", "原材料供应商"]) {
    await page.getByRole("button", { name: filterName, exact: true }).click();
    await page
      .locator("label.inventoryFilterOption")
      .filter({ hasText: supplierName })
      .click();
  }
  await expect(
    page.getByLabel("当前筛选供应商").getByText(supplierName),
  ).toHaveCount(2);
  const purchaseSection = page
    .locator("section.supplierPurchaseGroup")
    .filter({ has: page.getByRole("heading", { name: "辅料采购" }) });
  for (const header of [
    "日期",
    "名称",
    "型号",
    "单位",
    "数量",
    "单价",
    "金额",
    "备注",
  ]) {
    await expect(
      purchaseSection.getByRole("columnheader", { name: header }),
    ).toBeVisible();
  }
  const rawMaterialSection = page
    .locator("section.supplierPurchaseGroup")
    .filter({ has: page.getByRole("heading", { name: "原材料" }) });
  await expect(rawMaterialSection.getByText(rawMaterialName)).toBeVisible();
  await expect(
    rawMaterialSection.getByRole("columnheader", { name: "供货单位" }),
  ).toBeVisible();

  const [purchaseDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "导出辅料采购" }).click(),
  ]);
  expect(purchaseDownload.suggestedFilename()).toContain("供应商采购统计");
  expect(purchaseDownload.suggestedFilename()).toContain(`${currentMonth}月`);

  const [rawMaterialDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "导出原材料" }).click(),
  ]);
  expect(rawMaterialDownload.suggestedFilename()).toContain("供应商原材料");
  expect(rawMaterialDownload.suggestedFilename()).toContain(
    `${currentMonth}月`,
  );
});

test("other departments cannot see supplier management", async ({ page }) => {
  await page.goto("/");
  await waitForApi(page);
  await page.getByLabel("用户名").fill("diangong");
  await page.getByLabel("密码", { exact: true }).fill("diangong123");
  await page.getByRole("button", { name: "登录" }).click();

  await expect(page.getByRole("heading", { name: "普通库存" })).toBeVisible();
  await expect(page.getByRole("button", { name: "供应商管理" })).toHaveCount(0);
});

test("boss inventory flow hides the related department column", async ({
  page,
}) => {
  await page.goto("/");
  await waitForApi(page);
  await page.getByLabel("用户名").fill("boss");
  await page.getByLabel("密码", { exact: true }).fill("boss123");
  await page.getByRole("button", { name: "登录" }).click();
  await page.getByRole("button", { name: "库存流水" }).click();

  const movementSection = page
    .locator("section.panel")
    .filter({ has: page.getByRole("heading", { name: "库存流水" }) });
  const movementTable = movementSection.locator("table.movementsTable");
  const headers = movementTable.getByRole("columnheader");
  await expect(headers).toHaveCount(10);
  await expect(headers.nth(1)).toHaveText("部门");
  await expect(
    movementTable.getByRole("columnheader", { name: "关联部门" }),
  ).toHaveCount(0);
  await expect(
    movementSection.getByRole("button", { name: "导出" }),
  ).toBeVisible();
});

test("boss can open a product's complete inventory flow from the inventory table", async ({
  page,
}) => {
  await page.goto("/");
  await waitForApi(page);
  const supplierName = `端到端流水供应商-${Date.now()}`;
  const purchase = await createWarehousePurchase(page, supplierName);

  await page.getByLabel("用户名").fill("boss");
  await page.getByLabel("密码", { exact: true }).fill("boss123");
  await page.getByRole("button", { name: "登录" }).click();
  await page.getByLabel("搜索普通商品库存").fill(purchase.itemName);
  await page
    .getByRole("row", { name: `查看${purchase.itemName}商品库存流水` })
    .click();

  await expect(
    page.getByRole("heading", { name: "商品库存流水" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "完整流转记录" }),
  ).toBeVisible();
  await expect(page.getByText(supplierName)).toBeVisible();
  await expect(page.getByText("+2")).toBeVisible();
});

test("warehouse can register raw materials and boss can inspect them read-only", async ({
  page,
}) => {
  await page.goto("/");
  await waitForApi(page);
  const materialName = `端到端原材料-${Date.now()}`;
  const { vehicleNumber } = await createRawMaterialReceipt(page, materialName);

  await page.getByLabel("用户名").fill("warehouse");
  await page.getByLabel("密码", { exact: true }).fill("warehouse123");
  await page.getByRole("button", { name: "登录" }).click();
  await page.getByRole("button", { name: "原材料清单" }).click();
  const warehouseRow = page
    .locator("tr.rawMaterialRow")
    .filter({ hasText: vehicleNumber });
  await warehouseRow.getByRole("button", { name: "编辑" }).click();
  await expect(
    page.getByRole("heading", { name: "编辑原材料入库" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "修改历史" })).toHaveCount(0);
  await page.getByRole("button", { name: "关闭原材料详情" }).click();
  await page.getByTitle("退出登录").click();

  await page.getByLabel("用户名").fill("boss");
  await page.getByLabel("密码", { exact: true }).fill("boss123");
  await page.getByRole("button", { name: "登录" }).click();
  await page.getByRole("button", { name: "原材料清单" }).click();

  await expect(
    page.getByRole("heading", { name: "原材料清单", level: 2 }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "原材料入库登记" }),
  ).not.toBeVisible();

  const bossRow = page
    .locator("tr.rawMaterialRow")
    .filter({ hasText: vehicleNumber });
  await bossRow.getByRole("button", { name: "展开" }).click();
  await expect(page.getByText(materialName)).toBeVisible();
  await bossRow.getByRole("button", { name: "查看" }).click();
  await expect(
    page.getByRole("heading", { name: "原材料入库详情" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "保存修改" }),
  ).not.toBeVisible();
  await expect(page.getByRole("heading", { name: "修改历史" })).toBeVisible();
});

test("warehouse user can inspect every worksheet and import only the valid sheet", async ({
  page,
}) => {
  await waitForApi(page);
  await page.goto("/");
  await page.getByLabel("用户名").fill("warehouse");
  await page.getByLabel("密码", { exact: true }).fill("warehouse123");
  await page.getByRole("button", { name: "登录" }).click();
  await page.getByRole("button", { name: "采购入库" }).click();
  await page.getByRole("tab", { name: "Excel 批量导入" }).click();

  const uniqueName = `多表导入端到端-${Date.now()}`;
  const workbook = new ExcelJS.Workbook();
  const headers = [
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
  ];
  const valid = workbook.addWorksheet("正确表");
  valid.addRow(headers);
  valid.addRow([
    new Date(),
    "端到端类别",
    uniqueName,
    "E2E-XLSX",
    "件",
    2,
    5,
    10,
    "",
    "端到端供应商",
    0,
  ]);
  const invalid = workbook.addWorksheet("错误表");
  invalid.addRow(headers);
  invalid.addRow([
    new Date(),
    "端到端类别",
    `${uniqueName}-错误`,
    "E2E-BAD",
    "件",
    2,
    5,
    99,
    "",
    "端到端供应商",
    0,
  ]);
  workbook.addWorksheet("空表");

  await page.locator('input[type="file"]').setInputFiles({
    name: "多工作表验收.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
  });
  await page.getByRole("button", { name: "解析全部工作表" }).click();

  const validCard = page.locator(".purchaseSheetCard", { hasText: "正确表" });
  const invalidCard = page.locator(".purchaseSheetCard", { hasText: "错误表" });
  const emptyCard = page.locator(".purchaseSheetCard", { hasText: "空表" });
  await expect(validCard.getByText("可以导入")).toBeVisible();
  await expect(invalidCard.getByText("校验失败")).toBeVisible();
  await expect(
    invalidCard.getByRole("button", { name: "确认导入此 Sheet" }),
  ).toBeDisabled();
  await expect(
    emptyCard.getByText("该工作表为空，已检查并跳过。"),
  ).toBeVisible();

  page.once("dialog", (dialog) => dialog.accept());
  await validCard.getByRole("button", { name: "确认导入此 Sheet" }).click();
  await expect(validCard.getByText(/批次 #\d+/)).toBeVisible();

  const accessToken = await page.evaluate(() =>
    sessionStorage.getItem("warehouse_access_token"),
  );
  const inventory = await page.request.get("/api/inventory", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  expect(await inventory.json()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: uniqueName, stock: 2 }),
    ]),
  );
});

test("warehouse user can preview and import a BIFF8 XLS workbook", async ({
  page,
}) => {
  await waitForApi(page);
  await page.goto("/");
  await page.getByLabel("用户名").fill("warehouse");
  await page.getByLabel("密码", { exact: true }).fill("warehouse123");
  await page.getByRole("button", { name: "登录" }).click();
  await page.getByRole("button", { name: "采购入库" }).click();
  await page.getByRole("tab", { name: "Excel 批量导入" }).click();

  const uniqueName = `旧版导入端到端-${Date.now()}`;
  const worksheet = XLSX.utils.aoa_to_sheet([
    [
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
    ],
    [
      new Date().toISOString().slice(0, 10),
      "端到端类别",
      uniqueName,
      "E2E-XLS",
      "件",
      3,
      6,
      18,
      "旧版工作簿",
      "端到端供应商",
      0,
    ],
  ]);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "旧版正确表");

  await page.locator('input[type="file"]').setInputFiles({
    name: "旧版采购验收.xls",
    mimeType: "application/vnd.ms-excel",
    buffer: Buffer.from(
      XLSX.write(workbook, { type: "buffer", bookType: "biff8" }),
    ),
  });
  await page.getByRole("button", { name: "解析全部工作表" }).click();

  const card = page.locator(".purchaseSheetCard", { hasText: "旧版正确表" });
  await expect(card.getByText("可以导入")).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await card.getByRole("button", { name: "确认导入此 Sheet" }).click();
  await expect(card.getByText(/批次 #\d+/)).toBeVisible();

  const accessToken = await page.evaluate(() =>
    sessionStorage.getItem("warehouse_access_token"),
  );
  const inventory = await page.request.get("/api/inventory", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  expect(await inventory.json()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: uniqueName, stock: 3 }),
    ]),
  );
});

test("warehouse user can select multiple products for one batch outbound", async ({
  page,
}) => {
  await waitForApi(page);
  const apiLogin = await page.request.post("/api/auth/token", {
    data: { username: "warehouse", password: "warehouse123" },
  });
  expect(apiLogin.status()).toBe(200);
  const { accessToken } = (await apiLogin.json()) as { accessToken: string };
  const authHeaders = { Authorization: `Bearer ${accessToken}` };
  const namePrefix = `批量出库端到端-${Date.now()}`;
  const itemNames = [`${namePrefix}-甲`, `${namePrefix}-乙`];
  for (const [index, itemName] of itemNames.entries()) {
    const inbound = await page.request.post("/api/inbound/manual", {
      headers: authHeaders,
      data: {
        itemName,
        sku: `E2E-BATCH-${index + 1}`,
        category: "耗材类",
        unit: "件",
        quantity: 5,
        supplierName: "批量出库端到端供应商",
        totalAmount: 50,
        requiresRecycling: false,
      },
    });
    expect(inbound.status()).toBe(201);
  }

  await page.goto("/");
  await page.getByLabel("用户名").fill("warehouse");
  await page.getByLabel("密码", { exact: true }).fill("warehouse123");
  await page.getByRole("button", { name: "登录" }).click();
  await page.getByRole("button", { name: "商品出库" }).click();
  await expect(
    page.getByRole("heading", { name: "商品出库 / 部门调拨" }),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: "单件出库" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const recentOutboundTable = page.getByRole("table", {
    name: "库房近 7 天出库登记",
  });
  await expect(recentOutboundTable).toBeVisible();
  await expect(
    recentOutboundTable.getByRole("columnheader", { name: "成本流转" }),
  ).toHaveCount(0);
  await page.getByRole("tab", { name: "批量出库" }).click();
  await page.getByLabel("搜索商品", { exact: true }).fill(namePrefix);
  await page.getByLabel(`选择商品：${itemNames[0]}`).check();
  await page.getByLabel(`选择商品：${itemNames[1]}`).check();
  await page.getByLabel(`出库数量：${itemNames[0]}`).fill("2");
  await page.getByLabel(`出库数量：${itemNames[1]}`).fill("3");
  await page.getByLabel("使用人", { exact: true }).fill("端到端批量使用人");
  await page.getByRole("button", { name: "登记批量出库（2）" }).click();

  const dialog = page.getByRole("dialog", { name: "确认批量出库" });
  await expect(dialog).toContainText(itemNames[0]);
  await expect(dialog).toContainText(itemNames[1]);
  await dialog.getByRole("button", { name: "确认出库" }).click();
  await expect(page.getByText("批量出库已登记")).toBeVisible();
  const firstRecentRow = recentOutboundTable
    .getByRole("row")
    .filter({ hasText: itemNames[0] });
  const secondRecentRow = recentOutboundTable
    .getByRole("row")
    .filter({ hasText: itemNames[1] });
  await expect(firstRecentRow).toHaveCount(1);
  await expect(firstRecentRow).toContainText("-2");
  await expect(secondRecentRow).toHaveCount(1);
  await expect(secondRecentRow).toContainText("-3");

  const inventory = await page.request.get("/api/inventory", {
    headers: authHeaders,
  });
  expect(inventory.status()).toBe(200);
  expect(await inventory.json()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: itemNames[0], stock: 3 }),
      expect.objectContaining({ name: itemNames[1], stock: 2 }),
    ]),
  );
});
