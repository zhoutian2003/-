import { createRequire } from "node:module";
import ExcelJS from "exceljs";
import { createConnection } from "mysql2/promise";
import request from "supertest";
import type { Response as SuperAgentResponse } from "superagent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type * as SheetJS from "xlsx";
import { createApp } from "./app";
import {
  baselineMigrationId,
  getDatabaseConfig,
  migrateDatabase,
  productionConsumptionMigrationId,
  purchaseImportMigrationId,
  purchaseImportPrecisionMigrationId,
  purchaseInboundEditMigrationId,
  quoteIdentifier,
  rawMaterialsMigrationId,
  rawMaterialWeightPrecisionMigrationId,
  schemaVersion,
  supplierRawMaterialsMigrationId,
  type DatabaseConfig,
} from "./db";
import type { AuthUser } from "./auth";
import {
  commitPurchaseImportSheet,
  getRawMaterialWeightBalance,
  recordRawMaterialWeightMovement,
  reverseRawMaterialWeightMovement,
} from "./modules";
import { purchaseImportHeaders } from "./purchaseImport";

const require = createRequire(import.meta.url);
const XLSX = require("xlsx") as typeof SheetJS;

let appContext: Awaited<ReturnType<typeof createApp>>;
let testConfig: DatabaseConfig;

beforeAll(async () => {
  testConfig = testDatabaseConfig();
  appContext = await createApp({ database: testConfig });
});

afterAll(async () => {
  if (appContext) await appContext.db.close();
  if (testConfig) await dropTestDatabase(testConfig);
});

describe("department inventory api", () => {
  it("requires login and seeds departments/accounts", async () => {
    await request(appContext.app).get("/api/inventory").expect(401);

    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const departments = await warehouse.get("/api/departments").expect(200);
    expect(
      departments.body.map((department: { name: string }) => department.name),
    ).toEqual(["库房", "电工组", "液压组", "行走组", "布料组", "其他"]);

    const session = await warehouse.get("/api/auth/session").expect(200);
    expect(session.body.user).toMatchObject({
      username: "warehouse",
      role: "staff",
      departmentName: "库房",
    });
  });

  it("requires a supplier for new purchases and suggests existing names only to warehouse users", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const electrician = await signedInAgent("diangong", "diangong123");
    const boss = await signedInAgent("boss", "boss123");
    const basePayload = inboundPayload({ itemName: "供应商必填校验商品" });
    const { supplierName: _supplierName, ...missingSupplierPayload } =
      basePayload;

    await warehouse
      .post("/api/inbound/manual")
      .send(missingSupplierPayload)
      .expect(400);
    await warehouse
      .post("/api/inbound/manual")
      .send({ ...basePayload, supplierName: "" })
      .expect(400);
    await warehouse
      .post("/api/inbound/manual")
      .send({ ...basePayload, supplierName: "   " })
      .expect(400);

    const supplierName = "供应商必填测试";
    await warehouse
      .post("/api/inbound/manual")
      .send({ ...basePayload, supplierName })
      .expect(201);
    await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "供应商复用校验商品",
          supplierName,
        }),
      )
      .expect(201);

    const suppliers = (await warehouse.get("/api/suppliers").expect(200))
      .body as Array<{ id: number; name: string }>;
    expect(
      suppliers.filter((supplier) => supplier.name === supplierName),
    ).toHaveLength(1);

    const rawSupplierName = "原材料候选供应商";
    await warehouse
      .post("/api/raw-material-receipts")
      .send(rawMaterialReceiptPayload({ supplierName: rawSupplierName }))
      .expect(201);
    expect((await warehouse.get("/api/suppliers").expect(200)).body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: rawSupplierName }),
      ]),
    );
    expect(
      (
        await appContext.db
          .prepare("SELECT source FROM suppliers WHERE name = ?")
          .get<{ source: string }>(rawSupplierName)
      )?.source,
    ).toBe("other");
    await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "原材料供应商复用商品",
          supplierName: rawSupplierName,
        }),
      )
      .expect(201);
    expect(
      (
        await appContext.db
          .prepare("SELECT source FROM suppliers WHERE name = ?")
          .get<{ source: string }>(rawSupplierName)
      )?.source,
    ).toBe("purchase");
    await electrician.get("/api/suppliers").expect(403);
    await boss.get("/api/suppliers").expect(403);
  });

  it("requires an explicit recycling attribute for manual inbound", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const { requiresRecycling: _requiresRecycling, ...missingRecycling } =
      inboundPayload({ itemName: "回收属性必填商品" });

    await warehouse
      .post("/api/inbound/manual")
      .send(missingRecycling)
      .expect(400);
  });

  it("shares recent inbound registrations across the warehouse department without cross-department access", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const electrician = await signedInAgent("diangong", "diangong123");
    const boss = await signedInAgent("boss", "boss123");
    const departments = (await boss.get("/api/departments").expect(200))
      .body as Array<{ id: number; code: string }>;
    const warehouseDepartmentId = departments.find(
      (department) => department.code === "warehouse",
    )?.id;
    const electricianDepartmentId = departments.find(
      (department) => department.code === "diangong",
    )?.id;
    expect(warehouseDepartmentId).toBeDefined();

    const colleagueAccount = await boss
      .post("/api/users")
      .send({
        username: "recent.worker",
        displayName: "库房核对员",
        departmentId: warehouseDepartmentId,
        password: "worker123",
      })
      .expect(201);
    const colleague = await signedInAgent("recent.worker", "worker123");

    const olderPurchaseDate = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "近期登记旧购买日期商品",
          sku: "RECENT-OLD-DATE",
          quantity: 2,
          unitPrice: 12.34,
          totalAmount: 24.68,
          supplierName: "近期核对供应商甲",
          purchasedAt: "2025-01-05",
          requiresRecycling: true,
          notes: "旧购买日期仍按登记时间展示",
        }),
      )
      .expect(201);
    const colleagueInbound = await colleague
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "同部门同事登记商品",
          sku: "RECENT-COLLEAGUE",
          quantity: 3,
          unitPrice: 5,
          totalAmount: 15,
          supplierName: "近期核对供应商乙",
          notes: "同部门可见",
        }),
      )
      .expect(201);

    for (const agent of [warehouse, colleague]) {
      const response = await agent
        .get(
          `/api/inbound/recent?departmentId=${electricianDepartmentId ?? 999}&userId=1`,
        )
        .expect(200);
      expect(response.headers["cache-control"]).toBe("no-store");
      const records = (
        response.body as Array<{ records: Array<Record<string, unknown>> }>
      ).flatMap((group) => group.records);
      expect(records).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: olderPurchaseDate.body.id,
            operatorName: "库房",
            purchasedAt: expect.stringContaining("2025-01-05"),
            category: "电器类",
            itemName: "近期登记旧购买日期商品",
            sku: "RECENT-OLD-DATE",
            quantity: 2,
            unit: "件",
            unitPrice: 12.34,
            amount: 24.68,
            supplierName: "近期核对供应商甲",
            requiresRecycling: true,
            notes: "旧购买日期仍按登记时间展示",
          }),
          expect.objectContaining({
            id: colleagueInbound.body.id,
            operatorName: "库房核对员",
            itemName: "同部门同事登记商品",
          }),
        ]),
      );
      for (const record of records) {
        expect(record).not.toHaveProperty("departmentId");
        expect(record).not.toHaveProperty("operatorUserId");
        expect(record).not.toHaveProperty("username");
        expect(record).not.toHaveProperty("inventory");
        expect(record).not.toHaveProperty("costStatus");
        expect(record).not.toHaveProperty("transactionId");
      }
    }

    await appContext.db
      .prepare(
        "UPDATE inventory_transactions SET created_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 8 DAY) WHERE id = ?",
      )
      .run(olderPurchaseDate.body.transactionId);
    const afterWindow = (await warehouse.get("/api/inbound/recent").expect(200))
      .body as Array<{
      records: Array<{ id: number }>;
    }>;
    expect(afterWindow.flatMap((group) => group.records)).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: olderPurchaseDate.body.id }),
      ]),
    );
    const agedUpdatePayload = inboundPayload({
      itemId: olderPurchaseDate.body.itemId,
      itemName: "近期登记旧购买日期商品",
      sku: "RECENT-OLD-DATE",
      quantity: 2,
      unitPrice: 12.34,
      totalAmount: 24.68,
      supplierName: "近期核对供应商甲",
      purchasedAt: "2025-01-05",
      requiresRecycling: true,
      notes: "旧购买日期仍按登记时间展示",
      changeReason: "验证七天修改边界",
    });
    await warehouse
      .put(`/api/inbound/${olderPurchaseDate.body.id}`)
      .send(agedUpdatePayload)
      .expect(409);
    await electrician
      .put(`/api/inbound/${colleagueInbound.body.id}`)
      .send(agedUpdatePayload)
      .expect(403);
    await boss
      .get(`/api/inbound/${colleagueInbound.body.id}/history`)
      .expect(403);

    await electrician.get("/api/inbound/recent").expect(403);
    await boss.get("/api/inbound/recent").expect(403);
    await boss.get("/api/movements").expect(200);

    await boss.delete(`/api/users/${colleagueAccount.body.id}`).expect(200);
    const afterDeletion = (
      await warehouse.get("/api/inbound/recent").expect(200)
    ).body as Array<{
      records: Array<{ id: number; operatorName: string }>;
    }>;
    expect(afterDeletion.flatMap((group) => group.records)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: colleagueInbound.body.id,
          operatorName: "库房核对员",
        }),
      ]),
    );
  });

  it("updates an unused purchase inbound in place and records a complete audit history", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const inbound = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "采购修改原商品",
          sku: "EDIT-OLD",
          quantity: 2,
          unitPrice: 10,
          totalAmount: 20,
          supplierName: "采购修改原供应商",
          purchasedAt: "2026-08-10",
          notes: "修改前备注",
        }),
      )
      .expect(201);
    await appContext.db
      .prepare(
        "DELETE FROM purchase_inbound_audits WHERE movement_id = ? AND action = 'create'",
      )
      .run(inbound.body.id);
    await migrateDatabase(appContext.db);

    const updatePayload = inboundPayload({
      category: "劳保用品",
      itemName: "采购修改新商品",
      sku: "EDIT-NEW",
      unit: "双",
      quantity: 2.5,
      unitPrice: 8.4,
      totalAmount: 21,
      supplierName: "采购修改新供应商",
      purchasedAt: "2026-08-11",
      requiresRecycling: true,
      notes: "修改后备注",
      changeReason: "库房录入时选错商品",
    });
    await warehouse
      .put(`/api/inbound/${inbound.body.id}`)
      .send({ ...updatePayload, changeReason: undefined })
      .expect(400);

    const updated = await warehouse
      .put(`/api/inbound/${inbound.body.id}`)
      .send(updatePayload)
      .expect(200);
    expect(updated.body).toMatchObject({
      id: inbound.body.id,
      category: "劳保用品",
      itemName: "采购修改新商品",
      sku: "EDIT-NEW",
      unit: "双",
      quantity: 2.5,
      unitPrice: 8.4,
      amount: 21,
      supplierName: "采购修改新供应商",
      requiresRecycling: true,
      notes: "修改后备注",
    });
    expect(updated.body.itemId).not.toBe(inbound.body.itemId);

    const history = await warehouse
      .get(`/api/inbound/${inbound.body.id}/history`)
      .expect(200);
    expect(history.body).toHaveLength(2);
    expect(history.body[0]).toMatchObject({
      movementId: inbound.body.id,
      action: "update",
      changeReason: "库房录入时选错商品",
      changedByName: "库房",
      before: {
        itemId: inbound.body.itemId,
        itemName: "采购修改原商品",
        quantity: 2,
        amount: 20,
      },
      after: {
        itemId: updated.body.itemId,
        itemName: "采购修改新商品",
        quantity: 2.5,
        amount: 21,
      },
    });
    expect(history.body[1]).toMatchObject({
      action: "create",
      before: null,
      after: { itemName: "采购修改原商品" },
    });

    const recentRecords = (
      (await warehouse.get("/api/inbound/recent").expect(200)).body as Array<{
        records: Array<Record<string, unknown>>;
      }>
    ).flatMap((group) => group.records);
    expect(recentRecords).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: inbound.body.id,
          itemId: updated.body.itemId,
          itemName: "采购修改新商品",
          quantity: 2.5,
          unitPrice: 8.4,
          amount: 21,
          canEdit: true,
          editBlockedReason: null,
          usageStatus: "unused",
        }),
      ]),
    );

    const inventory = (await warehouse.get("/api/inventory").expect(200)).body;
    expect(findStock(inventory, "采购修改原商品")).toBe(0);
    expect(findStock(inventory, "采购修改新商品")).toBe(2.5);
    expect((await warehouse.get("/api/items").expect(200)).body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "采购修改原商品" }),
        expect.objectContaining({ name: "采购修改新商品" }),
      ]),
    );
    expect(
      (await warehouse.get("/api/supplier-purchases").expect(200)).body,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: inbound.body.id,
          itemName: "采购修改新商品",
          supplierName: "采购修改新供应商",
          quantity: 2.5,
          unitPrice: 8.4,
          amount: 21,
        }),
      ]),
    );
  });

  it("uses FIFO batches for edit locks and rejects a date change that would enter historical consumption", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const first = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "采购批次锁定测试商品",
          sku: "EDIT-FIFO",
          quantity: 10,
          totalAmount: 100,
          purchasedAt: "2026-08-01",
        }),
      )
      .expect(201);
    const second = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemId: first.body.itemId,
          itemName: "采购批次锁定测试商品",
          sku: "EDIT-FIFO",
          quantity: 5,
          totalAmount: 50,
          purchasedAt: "2026-08-02",
        }),
      )
      .expect(201);
    await warehouse
      .post("/api/outbound")
      .send({
        itemId: first.body.itemId,
        quantity: 3,
        mode: "consume",
        usagePersonName: "采购修改FIFO测试",
        outboundAt: "2026-08-03",
      })
      .expect(201);

    const recentAfterOldConsumption = (
      (await warehouse.get("/api/inbound/recent").expect(200)).body as Array<{
        records: Array<{
          id: number;
          canEdit: boolean;
          usageStatus: string;
        }>;
      }>
    ).flatMap((group) => group.records);
    expect(
      recentAfterOldConsumption.find((row) => row.id === first.body.id),
    ).toMatchObject({
      canEdit: false,
      usageStatus: "consumed",
    });
    expect(
      recentAfterOldConsumption.find((row) => row.id === second.body.id),
    ).toMatchObject({
      canEdit: true,
      usageStatus: "unused",
    });

    const secondUpdate = inboundPayload({
      itemId: first.body.itemId,
      itemName: "采购批次锁定测试商品",
      sku: "EDIT-FIFO",
      quantity: 6,
      totalAmount: 60,
      purchasedAt: "2026-08-02",
      changeReason: "只修正未使用的新批次数量",
    });
    await warehouse
      .put(`/api/inbound/${second.body.id}`)
      .send(secondUpdate)
      .expect(200);

    const prospective = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "采购日期回溯测试商品",
          sku: "EDIT-DATE-TARGET",
          quantity: 1,
          totalAmount: 10,
          purchasedAt: "2026-08-04",
        }),
      )
      .expect(201);
    await warehouse
      .put(`/api/inbound/${prospective.body.id}`)
      .send(
        inboundPayload({
          itemId: first.body.itemId,
          itemName: "采购批次锁定测试商品",
          sku: "EDIT-FIFO",
          quantity: 1,
          totalAmount: 10,
          purchasedAt: "2026-07-31",
          changeReason: "验证历史消耗模拟",
        }),
      )
      .expect(409);

    await warehouse
      .post("/api/outbound")
      .send({
        itemId: first.body.itemId,
        quantity: 8,
        mode: "consume",
        usagePersonName: "采购修改FIFO测试",
        outboundAt: "2026-08-05",
      })
      .expect(201);
    await warehouse
      .put(`/api/inbound/${second.body.id}`)
      .send(secondUpdate)
      .expect(409);
  });

  it("treats active reservations as FIFO batch usage without locking a later untouched batch", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const first = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "采购预留锁定测试商品",
          sku: "EDIT-RESERVE",
          quantity: 5,
          totalAmount: 50,
          purchasedAt: "2026-08-01",
        }),
      )
      .expect(201);
    const second = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemId: first.body.itemId,
          itemName: "采购预留锁定测试商品",
          sku: "EDIT-RESERVE",
          quantity: 2,
          totalAmount: 20,
          purchasedAt: "2026-08-02",
        }),
      )
      .expect(201);
    const department = await appContext.db
      .prepare("SELECT id FROM departments WHERE code = 'warehouse'")
      .get<{ id: number }>();
    expect(department).toBeDefined();
    const draft = await appContext.db
      .prepare(
        `INSERT INTO product_outbound_drafts
          (product_name, project_name, source_department_id, outbound_at, status)
         VALUES (?, ?, ?, UTC_TIMESTAMP(), 'pending')`,
      )
      .run("采购入库预留测试成品", "采购入库预留测试项目", department!.id);
    const reservation = await appContext.db
      .prepare(
        `INSERT INTO inventory_reservations
          (draft_id, item_id, department_id, quantity, status)
         VALUES (?, ?, ?, ?, 'active')`,
      )
      .run(draft.insertId, first.body.itemId, department!.id, 4);

    const secondUpdate = inboundPayload({
      itemId: first.body.itemId,
      itemName: "采购预留锁定测试商品",
      sku: "EDIT-RESERVE",
      quantity: 3,
      totalAmount: 30,
      purchasedAt: "2026-08-02",
      changeReason: "验证旧批次预留不误锁新批次",
    });
    await warehouse
      .put(`/api/inbound/${second.body.id}`)
      .send(secondUpdate)
      .expect(200);

    await appContext.db
      .prepare("UPDATE inventory_reservations SET quantity = ? WHERE id = ?")
      .run(6, reservation.insertId);
    const recentRecords = (
      (await warehouse.get("/api/inbound/recent").expect(200)).body as Array<{
        records: Array<{
          id: number;
          canEdit: boolean;
          editBlockedReason: string | null;
          usageStatus: string;
        }>;
      }>
    ).flatMap((group) => group.records);
    expect(
      recentRecords.find((row) => row.id === second.body.id),
    ).toMatchObject({
      canEdit: false,
      usageStatus: "reserved",
      editBlockedReason: expect.stringContaining("预留"),
    });
    await warehouse
      .put(`/api/inbound/${second.body.id}`)
      .send(secondUpdate)
      .expect(409);

    await appContext.db
      .prepare(
        "UPDATE inventory_reservations SET status = 'released', released_at = UTC_TIMESTAMP() WHERE id = ?",
      )
      .run(reservation.insertId);
  });

  it("keeps repeated updates in place and serializes a concurrent outbound against editing", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const repeated = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "采购重复提交测试商品",
          sku: "EDIT-REPEAT",
          quantity: 2,
          totalAmount: 20,
        }),
      )
      .expect(201);
    const repeatedPayload = inboundPayload({
      itemId: repeated.body.itemId,
      itemName: "采购重复提交测试商品",
      sku: "EDIT-REPEAT",
      quantity: 3,
      totalAmount: 30,
      changeReason: "重复提交安全验证",
    });
    const repeatedResults = await Promise.all([
      warehouse.put(`/api/inbound/${repeated.body.id}`).send(repeatedPayload),
      warehouse.put(`/api/inbound/${repeated.body.id}`).send(repeatedPayload),
    ]);
    expect(repeatedResults.map((response) => response.status)).toEqual([
      200, 200,
    ]);
    await expect(stockForItem(repeated.body.itemId)).resolves.toBe(3);
    const repeatedMovementCount = await appContext.db
      .prepare(
        `SELECT COUNT(*) AS count FROM stock_movements
         WHERE id = ? AND item_id = ? AND quantity_delta = 3`,
      )
      .get<{ count: number | string }>(repeated.body.id, repeated.body.itemId);
    expect(Number(repeatedMovementCount?.count)).toBe(1);

    const concurrent = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "采购并发领用测试商品",
          sku: "EDIT-CONCURRENT",
          quantity: 2,
          totalAmount: 20,
        }),
      )
      .expect(201);
    const concurrentPayload = inboundPayload({
      itemId: concurrent.body.itemId,
      itemName: "采购并发领用测试商品",
      sku: "EDIT-CONCURRENT",
      quantity: 2,
      totalAmount: 20,
      notes: "并发修改已执行",
      changeReason: "并发领用安全验证",
    });
    const [updateResult, outboundResult] = await Promise.all([
      warehouse
        .put(`/api/inbound/${concurrent.body.id}`)
        .send(concurrentPayload),
      warehouse.post("/api/outbound").send({
        itemId: concurrent.body.itemId,
        quantity: 1,
        mode: "consume",
        usagePersonName: "并发领用测试",
      }),
    ]);
    expect(outboundResult.status).toBe(201);
    expect([200, 409]).toContain(updateResult.status);
    await warehouse
      .put(`/api/inbound/${concurrent.body.id}`)
      .send(concurrentPayload)
      .expect(409);
    await expect(stockForItem(concurrent.body.itemId)).resolves.toBe(1);
  });

  it("updates an Excel import row while preserving its source position and refreshing batch totals", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const session = await warehouse.get("/api/auth/session").expect(200);
    const user = session.body.user as AuthUser;
    const committed = await commitPurchaseImportSheet(
      appContext.db,
      {
        fingerprint: "6".repeat(64),
        originalFilename: "采购修改测试.xlsx",
        sheetName: "修改测试表",
        rows: [
          {
            rowNumber: 2,
            purchasedAt: "2026-08-06",
            category: "Excel修改测试类",
            itemName: "Excel修改测试商品",
            sku: "EDIT-EXCEL",
            unit: "件",
            quantity: 2,
            unitPrice: 10,
            totalAmount: 20,
            sourceQuantity: "2.000",
            sourceUnitPrice: "10.000",
            sourceTotalAmount: "20.000",
            notes: "Excel第一行",
            supplierName: "Excel修改测试供应商",
            requiresRecycling: false,
          },
          {
            rowNumber: 3,
            purchasedAt: "2026-08-06",
            category: "Excel修改测试类",
            itemName: "Excel修改测试商品",
            sku: "EDIT-EXCEL",
            unit: "件",
            quantity: 3,
            unitPrice: 10,
            totalAmount: 30,
            sourceQuantity: "3.000",
            sourceUnitPrice: "10.000",
            sourceTotalAmount: "30.000",
            notes: "Excel第二行",
            supplierName: "Excel修改测试供应商",
            requiresRecycling: false,
          },
        ],
      },
      user,
    );
    const importedRows = await appContext.db.query<{
      movementId: number;
      itemId: number;
      sourceRowNumber: number;
    }>(
      `SELECT pir.movement_id AS movementId, sm.item_id AS itemId,
              pir.source_row_number AS sourceRowNumber
       FROM purchase_import_rows pir
       JOIN stock_movements sm ON sm.id = pir.movement_id
       WHERE pir.batch_id = ?
       ORDER BY pir.source_row_number`,
      [committed.batchId],
    );
    expect(importedRows).toHaveLength(2);

    await warehouse
      .put(`/api/inbound/${importedRows[0].movementId}`)
      .send(
        inboundPayload({
          itemId: importedRows[0].itemId,
          category: "Excel修改测试类",
          itemName: "Excel修改测试商品",
          sku: "EDIT-EXCEL",
          quantity: 4,
          unitPrice: 12.5,
          totalAmount: 50,
          supplierName: "Excel修改后供应商",
          purchasedAt: "2026-08-07",
          notes: "Excel第一行已修正",
          changeReason: "修正Excel第一行数量和价格",
        }),
      )
      .expect(200);

    const updatedSourceRow = await appContext.db
      .prepare(
        `SELECT source_row_number AS sourceRowNumber,
                source_quantity AS sourceQuantity,
                source_unit_price AS sourceUnitPrice,
                source_total_amount AS sourceAmount
         FROM purchase_import_rows WHERE movement_id = ?`,
      )
      .get<{
        sourceRowNumber: number;
        sourceQuantity: number | string;
        sourceUnitPrice: number | string;
        sourceAmount: number | string;
      }>(importedRows[0].movementId);
    expect(updatedSourceRow).toMatchObject({ sourceRowNumber: 2 });
    expect(Number(updatedSourceRow?.sourceQuantity)).toBe(4);
    expect(Number(updatedSourceRow?.sourceUnitPrice)).toBe(12.5);
    expect(Number(updatedSourceRow?.sourceAmount)).toBe(50);

    const batch = await appContext.db
      .prepare(
        `SELECT original_filename AS originalFilename, sheet_name AS sheetName,
                row_count AS rowCount, total_quantity AS totalQuantity,
                total_amount AS totalAmount
         FROM purchase_import_batches WHERE id = ?`,
      )
      .get<{
        originalFilename: string;
        sheetName: string;
        rowCount: number;
        totalQuantity: number | string;
        totalAmount: number | string;
      }>(committed.batchId);
    expect(batch).toMatchObject({
      originalFilename: "采购修改测试.xlsx",
      sheetName: "修改测试表",
      rowCount: 2,
    });
    expect(Number(batch?.totalQuantity)).toBe(7);
    expect(Number(batch?.totalAmount)).toBe(80);

    const recentGroup = (
      (await warehouse.get("/api/inbound/recent").expect(200)).body as Array<{
        batchId: number | null;
        originalFilename: string | null;
        sheetName: string | null;
        totalQuantity: number;
        totalAmount: number;
        records: Array<{
          id: number;
          sourceRowNumber: number | null;
          sourceQuantity: string | null;
          sourceUnitPrice: string | null;
          sourceAmount: string | null;
        }>;
      }>
    ).find((group) => group.batchId === committed.batchId);
    expect(recentGroup).toMatchObject({
      originalFilename: "采购修改测试.xlsx",
      sheetName: "修改测试表",
      totalQuantity: 7,
      totalAmount: 80,
    });
    expect(
      recentGroup?.records.find((row) => row.id === importedRows[0].movementId),
    ).toMatchObject({
      sourceRowNumber: 2,
      sourceQuantity: "4",
      sourceUnitPrice: "12.5",
      sourceAmount: "50",
    });
  });

  it("shares raw recent warehouse outbound rows without exposing costs", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const electrician = await signedInAgent("diangong", "diangong123");
    const boss = await signedInAgent("boss", "boss123");
    const departments = (await boss.get("/api/departments").expect(200))
      .body as Array<{ id: number; code: string }>;
    const warehouseDepartmentId = departments.find(
      (department) => department.code === "warehouse",
    )?.id;
    const electricianDepartmentId = departments.find(
      (department) => department.code === "diangong",
    )?.id;
    expect(warehouseDepartmentId).toBeDefined();
    expect(electricianDepartmentId).toBeDefined();

    const colleagueAccount = await boss
      .post("/api/users")
      .send({
        username: "recent.outbound.worker",
        displayName: "库房出库核对员",
        departmentId: warehouseDepartmentId,
        password: "worker123",
      })
      .expect(201);
    const colleague = await signedInAgent(
      "recent.outbound.worker",
      "worker123",
    );

    const firstInbound = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "近期出库多成本批次商品",
          sku: "RECENT-OUTBOUND-RAW",
          quantity: 1,
          totalAmount: 10,
          supplierName: "近期出库供应商甲",
        }),
      )
      .expect(201);
    await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemId: firstInbound.body.itemId,
          quantity: 1,
          totalAmount: 20,
          supplierName: "近期出库供应商乙",
        }),
      )
      .expect(201);

    const transfer = await colleague
      .post("/api/outbound")
      .send({
        itemId: firstInbound.body.itemId,
        quantity: 2,
        mode: "transfer",
        toDepartmentId: electricianDepartmentId,
        outboundAt: "2025-01-05",
        notes: "近期出库无成本核对",
      })
      .expect(201);

    for (const agent of [warehouse, colleague]) {
      const response = await agent
        .get(
          `/api/outbound/recent?departmentId=${electricianDepartmentId}&userId=1`,
        )
        .expect(200);
      expect(response.headers["cache-control"]).toBe("no-store");
      const rows = (response.body as Array<Record<string, unknown>>).filter(
        (row) => row.itemName === "近期出库多成本批次商品",
      );
      expect(rows).toHaveLength(2);
      expect(rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            createdAt: expect.stringContaining("2025-01-05"),
            departmentName: "库房",
            category: "电器类",
            itemName: "近期出库多成本批次商品",
            sku: "RECENT-OUTBOUND-RAW",
            unit: "件",
            movementType: "outbound",
            flowType: "transfer_out",
            quantityDelta: -1,
            reason: "调拨给电工组",
            notes: "近期出库无成本核对",
            operatorName: "库房出库核对员",
          }),
        ]),
      );
      for (const row of rows) {
        expect(row).not.toHaveProperty("amount");
        expect(row).not.toHaveProperty("unitPrice");
        expect(row).not.toHaveProperty("costStatus");
        expect(row).not.toHaveProperty("transactionId");
        expect(row).not.toHaveProperty("transactionAmountDelta");
        expect(row).not.toHaveProperty("valueScope");
      }
    }

    await electrician.get("/api/outbound/recent").expect(403);
    await boss.get("/api/outbound/recent").expect(403);

    await appContext.db
      .prepare(
        "UPDATE inventory_transactions SET created_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 8 DAY) WHERE id = ?",
      )
      .run(transfer.body.transactionId);
    const afterWindow = (
      await warehouse.get("/api/outbound/recent").expect(200)
    ).body as Array<{ itemName: string }>;
    expect(afterWindow).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          itemName: "近期出库多成本批次商品",
        }),
      ]),
    );

    await boss.delete(`/api/users/${colleagueAccount.body.id}`).expect(200);
  });

  it("reports only warehouse purchases, preserves missing suppliers, and exports current filters", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const boss = await signedInAgent("boss", "boss123");
    const electrician = await signedInAgent("diangong", "diangong123");

    const namedInbound = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "供应商报表商品",
          sku: "SUPPLIER-REPORT",
          unit: "箱",
          quantity: 3,
          totalAmount: 30,
          supplierName: "供应商报表甲",
          purchasedAt: "2026-06-01",
          notes: "报表命中记录",
        }),
      )
      .expect(201);
    await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "供应商报表其他月份商品",
          sku: "SUPPLIER-REPORT-OTHER-MONTH",
          supplierName: "供应商报表甲",
          purchasedAt: "2026-07-01",
        }),
      )
      .expect(201);
    const legacyInbound = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "历史未填写供应商商品",
          supplierName: "迁移前临时供应商",
          purchasedAt: "2025-05-01",
        }),
      )
      .expect(201);
    await appContext.db
      .prepare("UPDATE stock_movements SET supplier_id = NULL WHERE id = ?")
      .run(legacyInbound.body.id);

    const purchases = (
      await warehouse.get("/api/supplier-purchases").expect(200)
    ).body as Array<{
      id: number;
      supplierName: string | null;
      itemName: string;
      sku: string;
      unit: string;
      quantity: number;
      unitPrice: number | null;
      amount: number | null;
      notes: string;
    }>;
    expect(
      purchases.filter((purchase) => purchase.itemName === "供应商报表商品"),
    ).toEqual([
      expect.objectContaining({
        id: namedInbound.body.id,
        supplierName: "供应商报表甲",
        sku: "SUPPLIER-REPORT",
        unit: "箱",
        quantity: 3,
        unitPrice: 10,
        amount: 30,
        notes: "报表命中记录",
      }),
    ]);
    expect(purchases).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: legacyInbound.body.id,
          supplierName: null,
          itemName: "历史未填写供应商商品",
        }),
      ]),
    );
    await boss.get("/api/supplier-purchases").expect(200);
    await electrician.get("/api/supplier-purchases").expect(403);

    const namedExport = await warehouse
      .get(
        `/api/export/supplier-purchases.xlsx?year=2026&month=06&supplier=${encodeURIComponent("供应商报表甲")}`,
      )
      .buffer(true)
      .parse(binaryParser)
      .expect(200);
    const namedWorkbook = namedExport.body.toString("utf8");
    expect(namedWorkbook).toContain("供应商报表商品");
    expect(namedWorkbook).not.toContain("供应商报表其他月份商品");
    expect(namedWorkbook).not.toContain("历史未填写供应商商品");
    expect(namedWorkbook).toContain("合计");
    expect(namedExport.headers["content-disposition"]).toContain(
      encodeURIComponent("2026年_06月_供应商报表甲_供应商采购统计.xlsx"),
    );

    const missingExport = await boss
      .get("/api/export/supplier-purchases.xlsx?includeMissing=1")
      .buffer(true)
      .parse(binaryParser)
      .expect(200);
    expect(missingExport.body.toString("utf8")).toContain(
      "历史未填写供应商商品",
    );
    await electrician
      .get("/api/export/supplier-purchases.xlsx?month=06")
      .expect(403);
  });

  it("issues bearer tokens for the mini program and applies normal write permissions", async () => {
    const tokenLogin = await request(appContext.app)
      .post("/api/auth/token")
      .send({ username: "warehouse", password: "warehouse123" })
      .expect(200);
    const token = tokenLogin.body.accessToken as string;

    expect(tokenLogin.body).toMatchObject({
      user: { username: "warehouse", departmentName: "库房" },
      expiresIn: 8 * 60 * 60,
    });

    await request(appContext.app)
      .get("/api/inventory")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    await request(appContext.app)
      .post("/api/items")
      .set("Authorization", `Bearer ${token}`)
      .send({
        category: "测试类",
        name: "小程序令牌商品",
        sku: "TOKEN",
        unit: "件",
        minStock: 0,
      })
      .expect(201);

    await request(appContext.app)
      .post("/api/auth/logout")
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    await request(appContext.app)
      .get("/api/inventory")
      .set("Authorization", `Bearer ${token}`)
      .expect(401);
    await request(appContext.app)
      .get("/api/inventory")
      .set("Authorization", "Bearer invalid")
      .expect(401);
  });

  it("initializes new department and finished-goods schema", async () => {
    await expect(columnNames("departments")).resolves.toEqual(
      expect.arrayContaining(["id", "code", "name", "is_warehouse"]),
    );
    await expect(columnNames("users")).resolves.toEqual(
      expect.arrayContaining([
        "username",
        "password_hash",
        "role",
        "department_id",
      ]),
    );
    await expect(columnNames("items")).resolves.toEqual(
      expect.arrayContaining(["department_id"]),
    );
    const stockMovementColumns = await columnNames("stock_movements");
    expect(stockMovementColumns).toEqual(
      expect.arrayContaining([
        "transaction_id",
        "department_id",
        "related_department_id",
        "flow_type",
        "source_type",
        "operator_user_id",
      ]),
    );
    await expect(columnNames("inventory_transactions")).resolves.toEqual(
      expect.arrayContaining([
        "business_type",
        "value_scope",
        "occurred_at",
        "operator_user_id",
      ]),
    );
    await expect(columnType("stock_movements", "amount")).resolves.toBe(
      "decimal(42,30)",
    );
    await expect(columnType("stock_movements", "quantity_delta")).resolves.toBe(
      "decimal(42,30)",
    );
    await expect(
      columnType("purchase_import_batches", "total_quantity"),
    ).resolves.toBe("decimal(46,30)");
    await expect(
      columnType("purchase_import_batches", "total_amount"),
    ).resolves.toBe("decimal(46,30)");
    expect(stockMovementColumns).not.toContain("draft_id");
    await expect(tableExists("inbound_drafts")).resolves.toBe(false);
    await expect(tableExists("product_outbound_drafts")).resolves.toBe(true);
    await expect(columnType("recycling_records", "quantity")).resolves.toBe(
      "decimal(42,30)",
    );
    await expect(
      columnType("product_outbound_components", "quantity"),
    ).resolves.toBe("decimal(42,30)");
    await expect(
      columnType("product_outbound_draft_components", "quantity"),
    ).resolves.toBe("decimal(42,30)");
    await expect(
      columnType("inventory_reservations", "quantity"),
    ).resolves.toBe("decimal(42,30)");
    await expect(columnNames("product_outbound_drafts")).resolves.toEqual(
      expect.arrayContaining([
        "status",
        "confirmed_product_outbound_id",
        "created_by_user_id",
      ]),
    );
    await expect(
      tableExists("product_outbound_draft_components"),
    ).resolves.toBe(true);
    await expect(tableExists("inventory_reservations")).resolves.toBe(true);
    await expect(tableExists("raw_material_receipts")).resolves.toBe(true);
    await expect(tableExists("raw_material_receipt_groups")).resolves.toBe(
      true,
    );
    await expect(tableExists("raw_material_receipt_lines")).resolves.toBe(true);
    await expect(tableExists("raw_material_receipt_audits")).resolves.toBe(
      true,
    );
    await expect(tableExists("raw_material_weight_movements")).resolves.toBe(
      true,
    );
    await expect(tableExists("purchase_import_batches")).resolves.toBe(true);
    await expect(tableExists("purchase_import_rows")).resolves.toBe(true);
    await expect(tableExists("purchase_inbound_audits")).resolves.toBe(true);
    await expect(columnNames("raw_material_receipts")).resolves.toEqual(
      expect.arrayContaining([
        "document_weight",
        "document_weight_scale",
        "vehicle_number",
        "unit_price",
        "amount",
        "weighbridge_weight",
        "weighbridge_weight_scale",
        "weight_difference",
        "weight_difference_scale",
      ]),
    );
    await expect(
      columnType("raw_material_receipts", "document_weight"),
    ).resolves.toBe("decimal(18,6)");
    await expect(
      columnType("raw_material_receipt_groups", "weighbridge_weight"),
    ).resolves.toBe("decimal(18,6)");
    await expect(
      columnType("raw_material_weight_movements", "weight_delta"),
    ).resolves.toBe("decimal(18,6)");
    const rawMaterialMigration = await appContext.db
      .prepare(
        "SELECT migration_id AS migrationId FROM schema_migrations WHERE migration_id = ?",
      )
      .get<{ migrationId: string }>(rawMaterialsMigrationId);
    expect(rawMaterialMigration?.migrationId).toBe(rawMaterialsMigrationId);
    const rawMaterialWeightPrecisionMigration = await appContext.db
      .prepare(
        "SELECT migration_id AS migrationId FROM schema_migrations WHERE migration_id = ?",
      )
      .get<{ migrationId: string }>(rawMaterialWeightPrecisionMigrationId);
    expect(rawMaterialWeightPrecisionMigration?.migrationId).toBe(
      rawMaterialWeightPrecisionMigrationId,
    );
    const purchaseImportMigration = await appContext.db
      .prepare(
        "SELECT migration_id AS migrationId FROM schema_migrations WHERE migration_id = ?",
      )
      .get<{ migrationId: string }>(purchaseImportMigrationId);
    expect(purchaseImportMigration?.migrationId).toBe(
      purchaseImportMigrationId,
    );
    const purchaseImportPrecisionMigration = await appContext.db
      .prepare(
        "SELECT migration_id AS migrationId FROM schema_migrations WHERE migration_id = ?",
      )
      .get<{ migrationId: string }>(purchaseImportPrecisionMigrationId);
    expect(purchaseImportPrecisionMigration?.migrationId).toBe(
      purchaseImportPrecisionMigrationId,
    );
    const purchaseInboundEditMigration = await appContext.db
      .prepare(
        "SELECT migration_id AS migrationId FROM schema_migrations WHERE migration_id = ?",
      )
      .get<{ migrationId: string }>(purchaseInboundEditMigrationId);
    expect(purchaseInboundEditMigration?.migrationId).toBe(
      purchaseInboundEditMigrationId,
    );
    const supplierRawMaterialsMigration = await appContext.db
      .prepare(
        "SELECT migration_id AS migrationId FROM schema_migrations WHERE migration_id = ?",
      )
      .get<{ migrationId: string }>(supplierRawMaterialsMigrationId);
    expect(supplierRawMaterialsMigration?.migrationId).toBe(
      supplierRawMaterialsMigrationId,
    );
    await expect(columnNames("finished_goods")).resolves.toEqual(
      expect.arrayContaining([
        "product_name",
        "project_name",
        "usage_inventory_key",
        "usage_inventory_summary",
        "unit",
        "archived_at",
      ]),
    );
    await expect(columnNames("finished_good_usage_inventory")).resolves.toEqual(
      expect.arrayContaining([
        "finished_good_id",
        "item_id",
        "category",
        "item_name",
        "sku",
        "unit",
        "quantity_per_unit",
      ]),
    );
    await expect(columnNames("shipments")).resolves.toEqual(
      expect.arrayContaining([
        "receiver_company",
        "freight_amount",
        "carrier_name",
        "vehicle_type",
      ]),
    );
    await expect(columnNames("shipment_lines")).resolves.toEqual(
      expect.arrayContaining([
        "line_type",
        "finished_good_movement_id",
        "item_id",
        "stock_movement_id",
      ]),
    );

    await appContext.db.exec(
      "DROP TABLE inventory_reservations; DROP TABLE product_outbound_draft_components; DROP TABLE product_outbound_drafts;",
    );
    await expect(migrateDatabase(appContext.db)).resolves.toMatchObject({
      ready: true,
    });
    await expect(tableExists("product_outbound_drafts")).resolves.toBe(true);
    await expect(
      tableExists("product_outbound_draft_components"),
    ).resolves.toBe(true);
    await expect(tableExists("inventory_reservations")).resolves.toBe(true);

    await appContext.db.exec(
      "ALTER TABLE finished_goods DROP INDEX uq_finished_goods_product_project_usage_inventory",
    );
    await appContext.db.exec(
      "ALTER TABLE finished_goods ADD UNIQUE INDEX uq_finished_goods_product_usage_inventory (product_name, usage_inventory_key)",
    );
    const itemCountBeforeMigration = await appContext.db
      .prepare("SELECT COUNT(*) AS count FROM items")
      .get<{ count: number | string }>();
    await appContext.db
      .prepare(
        "UPDATE app_settings SET setting_value = 'stale-version' WHERE setting_key = 'schema_version'",
      )
      .run();
    await expect(createApp({ database: testConfig })).rejects.toThrow(
      "数据库尚未完成显式迁移",
    );
    await appContext.db
      .prepare(
        "UPDATE app_settings SET setting_value = ? WHERE setting_key = 'schema_version'",
      )
      .run(schemaVersion);
    await appContext.db
      .prepare("DELETE FROM schema_migrations WHERE migration_id = ?")
      .run(baselineMigrationId);
    await migrateDatabase(appContext.db);
    const restartContext = await createApp({ database: testConfig });
    await restartContext.db.close();
    const itemCountAfterMigration = await appContext.db
      .prepare("SELECT COUNT(*) AS count FROM items")
      .get<{ count: number | string }>();
    expect(Number(itemCountAfterMigration?.count)).toBe(
      Number(itemCountBeforeMigration?.count),
    );
    const finishedGoodIndexes = await appContext.db.query<{
      INDEX_NAME: string;
    }>(
      `
        SELECT INDEX_NAME
        FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'finished_goods'
      `,
    );
    expect(finishedGoodIndexes.map((index) => index.INDEX_NAME)).toContain(
      "uq_finished_goods_product_project_usage_inventory",
    );
    expect(finishedGoodIndexes.map((index) => index.INDEX_NAME)).not.toContain(
      "uq_finished_goods_product_usage_inventory",
    );
  });

  it("keeps production drafts reserved and confirms with pure inventory consumption", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const electrician = await signedInAgent("diangong", "diangong123");
    const boss = await signedInAgent("boss", "boss123");
    const departments = (await warehouse.get("/api/departments").expect(200))
      .body as Array<{ id: number; name: string }>;
    const electricianDepartment = departments.find(
      (department) => department.name === "电工组",
    );
    await expect(
      columnIsNullable("product_outbounds", "finished_good_id"),
    ).resolves.toBe(true);
    await expect(
      columnIsNullable("product_outbounds", "target_department_id"),
    ).resolves.toBe(true);
    await expect(
      columnIsNullable("product_outbound_drafts", "target_department_id"),
    ).resolves.toBe(true);
    await expect(
      foreignKeyDeleteRule(
        "finished_good_movements",
        "fk_finished_good_movements_operator_user_id",
      ),
    ).resolves.toBe("SET NULL");
    await expect(
      foreignKeyDeleteRule("shipments", "fk_shipments_operator_user_id"),
    ).resolves.toBe("SET NULL");
    await appContext.db.exec(`
      ALTER TABLE product_outbounds MODIFY COLUMN finished_good_id INT NOT NULL;
      ALTER TABLE product_outbounds MODIFY COLUMN target_department_id INT NOT NULL;
      ALTER TABLE product_outbound_drafts MODIFY COLUMN target_department_id INT NOT NULL;
      ALTER TABLE finished_good_movements DROP FOREIGN KEY fk_finished_good_movements_operator_user_id;
      ALTER TABLE finished_good_movements ADD CONSTRAINT fk_finished_good_movements_operator_user_id FOREIGN KEY (operator_user_id) REFERENCES users(id);
      ALTER TABLE shipments DROP FOREIGN KEY fk_shipments_operator_user_id;
      ALTER TABLE shipments ADD CONSTRAINT fk_shipments_operator_user_id FOREIGN KEY (operator_user_id) REFERENCES users(id);
    `);
    await appContext.db
      .prepare("DELETE FROM schema_migrations WHERE migration_id = ?")
      .run(productionConsumptionMigrationId);
    await expect(createApp({ database: testConfig })).rejects.toThrow(
      productionConsumptionMigrationId,
    );
    await migrateDatabase(appContext.db);
    await expect(
      columnIsNullable("product_outbounds", "finished_good_id"),
    ).resolves.toBe(true);
    await expect(
      columnIsNullable("product_outbounds", "target_department_id"),
    ).resolves.toBe(true);
    await expect(
      columnIsNullable("product_outbound_drafts", "target_department_id"),
    ).resolves.toBe(true);
    await expect(
      foreignKeyDeleteRule(
        "finished_good_movements",
        "fk_finished_good_movements_operator_user_id",
      ),
    ).resolves.toBe("SET NULL");
    await expect(
      foreignKeyDeleteRule("shipments", "fk_shipments_operator_user_id"),
    ).resolves.toBe("SET NULL");
    expect(electricianDepartment).toBeDefined();

    const inbound = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "待制作测试材料",
          sku: "DRAFT-RESERVE",
          quantity: 5,
          totalAmount: 50,
        }),
      )
      .expect(201);
    await warehouse
      .post("/api/outbound")
      .send({
        itemId: inbound.body.itemId,
        quantity: 5,
        mode: "transfer",
        toDepartmentId: electricianDepartment?.id,
      })
      .expect(201);
    const material = (
      await electrician.get("/api/inventory").expect(200)
    ).body.find((row: { name: string }) => row.name === "待制作测试材料");

    await warehouse.get("/api/product-outbounds").expect(403);
    await warehouse.get("/api/product-outbound-drafts").expect(403);
    await warehouse.post("/api/product-outbounds").send({}).expect(403);

    const draft = await electrician
      .post("/api/product-outbounds")
      .send({
        productName: "待确认成品",
        projectName: "待确认项目",
        finishedQuantity: 2,
        components: [{ itemId: material.id, quantity: 1.25 }],
      })
      .expect(201);
    expect(draft.body.status).toBe("pending");
    expect(draft.body.components[0]).toMatchObject({
      itemId: material.id,
      quantity: 1.25,
    });
    expect(
      (await electrician.get("/api/inventory").expect(200)).body.find(
        (row: { id: number }) => row.id === material.id,
      ),
    ).toMatchObject({ stock: 5, reservedStock: 1.25, availableStock: 3.75 });

    await electrician
      .patch(`/api/product-outbound-drafts/${draft.body.id}`)
      .send({
        productName: "待确认成品",
        projectName: "待确认项目",
        finishedQuantity: 2,
        components: [{ itemId: material.id, quantity: 0.75 }],
      })
      .expect(200);
    expect(
      (await electrician.get("/api/inventory").expect(200)).body.find(
        (row: { id: number }) => row.id === material.id,
      ),
    ).toMatchObject({ reservedStock: 0.75, availableStock: 4.25 });

    await electrician
      .post(`/api/product-outbound-drafts/${draft.body.id}/cancel`)
      .expect(200);
    expect(
      (await electrician.get("/api/inventory").expect(200)).body.find(
        (row: { id: number }) => row.id === material.id,
      ),
    ).toMatchObject({ reservedStock: 0, availableStock: 5 });

    const confirmDraft = await electrician
      .post("/api/product-outbound-drafts")
      .send({
        productName: "待确认成品",
        projectName: "待确认项目",
        finishedQuantity: 2,
        components: [{ itemId: material.id, quantity: 0.5 }],
      })
      .expect(201);
    const finishedGoodsBefore = await tableRowCount("finished_goods");
    const finishedMovementsBefore = await tableRowCount(
      "finished_good_movements",
    );
    const confirmed = await electrician
      .post(`/api/product-outbound-drafts/${confirmDraft.body.id}/confirm`)
      .expect(200);
    expect(confirmed.body).toMatchObject({
      productName: "待确认成品",
      finishedQuantity: 2,
    });
    expect(confirmed.body).not.toHaveProperty("finishedGoodId");
    expect(confirmed.body).not.toHaveProperty("targetDepartmentId");
    expect(
      (await electrician.get("/api/inventory").expect(200)).body.find(
        (row: { id: number }) => row.id === material.id,
      ),
    ).toMatchObject({ stock: 4.5, reservedStock: 0, availableStock: 4.5 });
    await expect(tableRowCount("finished_goods")).resolves.toBe(
      finishedGoodsBefore,
    );
    await expect(tableRowCount("finished_good_movements")).resolves.toBe(
      finishedMovementsBefore,
    );

    const productionMovement = (
      (await boss.get("/api/movements").expect(200)).body as Array<
        Record<string, unknown>
      >
    ).find(
      (movement) =>
        movement.itemId === material.id &&
        movement.flowType === "product_component",
    );
    expect(productionMovement).toMatchObject({
      amount: -5,
      relatedDepartmentName: null,
    });
    expect(productionMovement).not.toHaveProperty("companyAmountDelta");

    await electrician.get("/api/finished-goods/inventory").expect(404);
    await electrician.get("/api/shipments").expect(404);
    await boss.get("/api/export/shipments.xlsx").expect(404);
    await electrician.get("/api/product-outbound-options").expect(404);
    await boss.post("/api/product-outbounds").send({}).expect(403);
  });

  it("repairs existing seeded account passwords on startup", async () => {
    const repairConfig = testDatabaseConfig();
    let firstContext: Awaited<ReturnType<typeof createApp>> | null = null;
    let repairedContext: Awaited<ReturnType<typeof createApp>> | null = null;
    try {
      firstContext = await createApp({ database: repairConfig });
      await firstContext.db
        .prepare(
          "UPDATE users SET password_hash = 'wrong-password-hash' WHERE username = 'warehouse'",
        )
        .run();
      await firstContext.db.close();
      firstContext = null;

      repairedContext = await createApp({ database: repairConfig });
      const agent = request.agent(repairedContext.app);
      await agent
        .post("/api/auth/login")
        .send({ username: "warehouse", password: "warehouse123" })
        .expect(200);
    } finally {
      if (firstContext) await firstContext.db.close();
      if (repairedContext) await repairedContext.db.close();
      await dropTestDatabase(repairConfig);
    }
  }, 20000);

  it("lets only warehouse purchase inbound and stores stock in warehouse", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const electrician = await signedInAgent("diangong", "diangong123");

    await electrician
      .post("/api/inbound/manual")
      .send(
        inboundPayload({ itemName: "断路器", quantity: 3, totalAmount: 90 }),
      )
      .expect(403);

    const inbound = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "断路器",
          sku: "DZ47",
          quantity: 10,
          totalAmount: 300,
        }),
      )
      .expect(201);
    expect(inbound.body).toMatchObject({
      departmentName: "库房",
      flowType: "manual_inbound",
      sourceType: "purchase",
      reason: "采购入库",
      notes: "",
      quantityDelta: 10,
    });

    const warehouseInventory = await warehouse
      .get("/api/inventory")
      .expect(200);
    expect(findStock(warehouseInventory.body, "断路器")).toBe(10);
    const warehouseItems = await warehouse.get("/api/items").expect(200);
    expect(warehouseItems.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "断路器",
          sku: "DZ47",
          departmentName: "库房",
        }),
      ]),
    );

    const electricianInventory = await electrician
      .get("/api/inventory")
      .expect(200);
    expect(findStock(electricianInventory.body, "断路器")).toBe(0);
    expect(
      (await electrician.get("/api/items").expect(200)).body.some(
        (item: { name: string }) => item.name === "断路器",
      ),
    ).toBe(false);
  });

  it("accepts a zero-valued manual inbound as valued stock", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const boss = await signedInAgent("boss", "boss123");

    const inbound = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          category: "赠品",
          itemName: "零价商品",
          sku: "FREE-001",
          quantity: 2,
          supplierName: "赠品供应商",
          totalAmount: 0,
        }),
      )
      .expect(201);
    expect(inbound.body).toMatchObject({
      quantityDelta: 2,
      unitPrice: 0,
      amount: 0,
      costStatus: "valued",
    });

    const inventory = (await warehouse.get("/api/inventory").expect(200)).body;
    expect(
      inventory.find((row: { name: string }) => row.name === "零价商品"),
    ).toMatchObject({ stock: 2, inboundAveragePrice: 0 });

    const purchases = (await boss.get("/api/supplier-purchases").expect(200))
      .body;
    expect(
      purchases.find(
        (purchase: { itemName: string }) => purchase.itemName === "零价商品",
      ),
    ).toMatchObject({ quantity: 2, unitPrice: 0, amount: 0 });
  });

  it("records, edits, audits, filters, and exports raw material receipts", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const boss = await signedInAgent("boss", "boss123");
    const electrician = await signedInAgent("diangong", "diangong123");

    await electrician.get("/api/raw-material-receipts").expect(403);
    await electrician
      .post("/api/raw-material-receipts")
      .send(rawMaterialReceiptPayload())
      .expect(403);
    await warehouse
      .post("/api/raw-material-receipts")
      .send(rawMaterialReceiptPayload({ unitPrice: null }))
      .expect(400);

    const created = await warehouse
      .post("/api/raw-material-receipts")
      .send(rawMaterialReceiptPayload())
      .expect(201);
    expect(created.body).toMatchObject({
      receiptDate: "2026-07-17",
      vehicleNumber: "渝A12345",
      documentWeight: 2.5,
      amount: 10000,
      knownAmount: 10000,
      unpricedGroupCount: 0,
      weighbridgeWeight: 2.48,
      weightDifference: -0.02,
      createdByName: "库房",
      groups: [
        expect.objectContaining({
          name: "Q235钢板",
          supplierName: "供应商甲",
          unitPrice: 4000,
          amount: 10000,
          lines: [
            expect.objectContaining({
              specification: "10mm",
              unit: "张",
              quantity: 4,
            }),
          ],
        }),
      ],
    });

    await boss
      .post("/api/raw-material-receipts")
      .send(rawMaterialReceiptPayload())
      .expect(403);
    const visible = await boss
      .get("/api/raw-material-receipts?startDate=2026-07-01&endDate=2026-07-31")
      .expect(200);
    expect(visible.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: created.body.id,
          groups: [expect.objectContaining({ name: "Q235钢板" })],
        }),
      ]),
    );
    expect(
      (
        await boss
          .get(
            "/api/raw-material-receipts?startDate=2026-08-01&endDate=2026-08-31",
          )
          .expect(200)
      ).body,
    ).toEqual([]);

    const updated = await warehouse
      .put(`/api/raw-material-receipts/${created.body.id}`)
      .send(
        rawMaterialReceiptPayload({
          weighbridgeWeight: 2.5,
          supplierName: "原材料更新供应商",
          notes: "复磅后修正",
        }),
      )
      .expect(200);
    expect(updated.body).toMatchObject({
      weighbridgeWeight: 2.5,
      weightDifference: 0,
      vehicleNumber: "复磅后修正",
      groups: [expect.objectContaining({ supplierName: "原材料更新供应商" })],
      updatedByName: "库房",
    });

    const history = await boss
      .get(`/api/raw-material-receipts/${created.body.id}/history`)
      .expect(200);
    expect(history.body).toHaveLength(2);
    expect(history.body[0]).toMatchObject({
      action: "update",
      changedByName: "库房",
      before: { weighbridgeWeight: 2.48 },
      after: { weighbridgeWeight: 2.5 },
    });
    expect(history.body[1]).toMatchObject({
      action: "create",
      before: null,
    });
    await warehouse
      .get(`/api/raw-material-receipts/${created.body.id}/history`)
      .expect(403);

    const movements = await appContext.db
      .prepare(
        `
        SELECT movement_type AS movementType, weight_delta AS weightDelta
        FROM raw_material_weight_movements
        WHERE receipt_id = ?
        ORDER BY id
      `,
      )
      .all<{ movementType: string; weightDelta: number | string }>(
        created.body.id,
      );
    expect(
      movements.map((movement) => ({
        movementType: movement.movementType,
        weightDelta: Number(movement.weightDelta),
      })),
    ).toEqual([
      { movementType: "inbound", weightDelta: 2.48 },
      { movementType: "adjustment", weightDelta: 0.02 },
    ]);

    const exportResponse = await warehouse
      .get(
        "/api/export/raw-material-receipts.xlsx?startDate=2026-07-01&endDate=2026-07-31",
      )
      .buffer(true)
      .parse(binaryParser)
      .expect(200);
    expect(exportResponse.headers["content-disposition"]).toContain(
      encodeURIComponent("2026-07-01至2026-07-31_原材料清单.xlsx"),
    );
    const workbookText = exportResponse.body.toString("utf8");
    expect(workbookText).toContain("型号规格");
    expect(workbookText).not.toContain("入库编号");
    expect(workbookText).toContain(
      '<left style="thin"><color rgb="FF000000"/></left>',
    );
    expect(workbookText).toContain("Q235钢板");
    expect(workbookText).toContain("复磅后修正");

    await warehouse
      .post("/api/raw-material-receipts")
      .send(
        rawMaterialReceiptPayload({
          receiptDate: "2026-06-18",
          name: "其他月份更新供应商原料",
          supplierName: "原材料更新供应商",
        }),
      )
      .expect(201);

    const supplierExport = await warehouse
      .get(
        `/api/export/supplier-raw-materials.xlsx?year=2026&month=07&supplier=${encodeURIComponent("原材料更新供应商")}`,
      )
      .buffer(true)
      .parse(binaryParser)
      .expect(200);
    const supplierExportText = supplierExport.body.toString("utf8");
    expect(supplierExportText).toContain("Q235钢板");
    expect(supplierExportText).not.toContain("其他月份更新供应商原料");
    expect(supplierExportText).not.toContain("入库编号");
    expect(supplierExportText).toContain(
      '<left style="thin"><color rgb="FF000000"/></left>',
    );
    expect(supplierExport.headers["content-disposition"]).toContain(
      encodeURIComponent("2026年_07月_原材料更新供应商_供应商原材料.xlsx"),
    );
    await warehouse
      .post("/api/raw-material-receipts")
      .send(
        rawMaterialReceiptPayload({
          receiptDate: "2026-06-18",
          name: "另一供应商原料",
          supplierName: "原材料乙供应商",
        }),
      )
      .expect(201);
    await warehouse
      .post("/api/raw-material-receipts")
      .send(
        rawMaterialReceiptPayload({
          receiptDate: "2025-06-18",
          name: "跨年排除原料",
          supplierName: "原材料历史供应商",
        }),
      )
      .expect(201);

    const allSupplierExport = await boss
      .get("/api/export/supplier-raw-materials.xlsx?year=2026")
      .buffer(true)
      .parse(binaryParser)
      .expect(200);
    expect(allSupplierExport.headers["content-disposition"]).toContain(
      encodeURIComponent("2026年_供应商原材料.xlsx"),
    );
    const allSupplierWorkbook = XLSX.read(allSupplierExport.body, {
      type: "buffer",
    });
    expect(allSupplierWorkbook.SheetNames).toEqual(
      expect.arrayContaining(["原材料更新供应商", "原材料乙供应商"]),
    );
    const allSupplierWorkbookText = allSupplierExport.body.toString("utf8");
    expect(allSupplierWorkbookText).toContain("Q235钢板");
    expect(allSupplierWorkbookText).toContain("另一供应商原料");
    expect(allSupplierWorkbookText).not.toContain("跨年排除原料");

    await boss
      .get(
        `/api/export/supplier-raw-materials.xlsx?supplier=${encodeURIComponent("原材料更新供应商")}&supplier=${encodeURIComponent("原材料乙供应商")}`,
      )
      .expect(400);
    await electrician
      .get(
        `/api/export/supplier-raw-materials.xlsx?month=07&supplier=${encodeURIComponent("原材料更新供应商")}`,
      )
      .expect(403);
  });

  it("canonicalizes supplier aliases when raw-material receipts are created and edited", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const created = await warehouse
      .post("/api/raw-material-receipts")
      .send(rawMaterialReceiptPayload({ supplierName: "重庆明云商贸" }))
      .expect(201);

    expect(created.body.groups).toEqual([
      expect.objectContaining({ supplierName: "重庆明云商贸有限公司" }),
    ]);

    const updated = await warehouse
      .put(`/api/raw-material-receipts/${created.body.id}`)
      .send(
        rawMaterialReceiptPayload({
          supplierName: "重庆明云 商贸\n有限公司",
        }),
      )
      .expect(200);
    expect(updated.body.groups).toEqual([
      expect.objectContaining({ supplierName: "重庆明云商贸有限公司" }),
    ]);

    const supplierRows = await appContext.db
      .prepare("SELECT name FROM suppliers WHERE name IN (?, ?) ORDER BY name")
      .all<{ name: string }>("重庆明云商贸", "重庆明云商贸有限公司");
    expect(supplierRows).toEqual([{ name: "重庆明云商贸有限公司" }]);
  });

  it("stores six-decimal raw-material weights with their entered scales", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const boss = await signedInAgent("boss", "boss123");
    const created = await warehouse
      .post("/api/raw-material-receipts")
      .send(
        rawMaterialReceiptPayload({
          documentWeight: "1.230000",
          weighbridgeWeight: "1.230456",
        }),
      )
      .expect(201);

    expect(created.body).toMatchObject({
      documentWeight: 1.23,
      documentWeightScale: 6,
      weighbridgeWeight: 1.230456,
      weighbridgeWeightScale: 6,
      weightDifference: 0.000456,
      weightDifferenceScale: 6,
      groups: [
        expect.objectContaining({
          documentWeightScale: 6,
          weighbridgeWeightScale: 6,
          weightDifferenceScale: 6,
        }),
      ],
    });
    const movement = await appContext.db
      .prepare(
        `
        SELECT weight_delta AS weightDelta, weight_delta_scale AS weightDeltaScale
        FROM raw_material_weight_movements
        WHERE receipt_id = ?
      `,
      )
      .get<{ weightDelta: number | string; weightDeltaScale: number }>(
        created.body.id,
      );
    expect(movement).toEqual({ weightDelta: 1.230456, weightDeltaScale: 6 });

    const history = await boss
      .get(`/api/raw-material-receipts/${created.body.id}/history`)
      .expect(200);
    expect(history.body[0].after).toMatchObject({
      documentWeightScale: 6,
      weighbridgeWeightScale: 6,
      weightDifferenceScale: 6,
    });

    await warehouse
      .post("/api/raw-material-receipts")
      .send(rawMaterialReceiptPayload({ documentWeight: "1.2300000" }))
      .expect(400);
  });

  it("allows warehouse staff to split identical materials into separate weight groups", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const group = {
      name: "同批钢板",
      supplierName: "同一供应商",
      documentWeight: 1,
      unitPrice: 4000,
      weighbridgeWeight: 0.99,
      lines: [{ specification: "10mm", unit: "张", quantity: 2 }],
    };

    const created = await warehouse
      .post("/api/raw-material-receipts")
      .send({
        receiptDate: "2026-07-17",
        vehicleNumber: "渝A-SPLIT",
        groups: [
          group,
          {
            ...group,
            lines: [{ specification: "12mm", unit: "张", quantity: 3 }],
          },
        ],
      })
      .expect(201);

    expect(created.body).toMatchObject({
      documentWeight: 2,
      weighbridgeWeight: 1.98,
      amount: 8000,
      groups: [
        expect.objectContaining({ name: "同批钢板", amount: 4000 }),
        expect.objectContaining({ name: "同批钢板", amount: 4000 }),
      ],
    });
  });

  it("backfills historical raw-material supplier names through migration", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const supplierName = "历史原材料回填供应商";
    await warehouse
      .post("/api/raw-material-receipts")
      .send(rawMaterialReceiptPayload({ supplierName }))
      .expect(201);
    await appContext.db
      .prepare("DELETE FROM suppliers WHERE name = ?")
      .run(supplierName);
    await appContext.db
      .prepare("DELETE FROM schema_migrations WHERE migration_id = ?")
      .run(supplierRawMaterialsMigrationId);

    await expect(migrateDatabase(appContext.db)).resolves.toMatchObject({
      ready: true,
    });
    expect(
      await appContext.db
        .prepare("SELECT name, source FROM suppliers WHERE name = ?")
        .get<{ name: string; source: string }>(supplierName),
    ).toEqual({ name: supplierName, source: "other" });
  });

  it("rolls back a raw material receipt when its weight movement fails", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const counts = async () => {
      const [receipts, audits, movements] = await Promise.all([
        appContext.db
          .prepare("SELECT COUNT(*) AS count FROM raw_material_receipts")
          .get<{ count: number | string }>(),
        appContext.db
          .prepare("SELECT COUNT(*) AS count FROM raw_material_receipt_audits")
          .get<{ count: number | string }>(),
        appContext.db
          .prepare(
            "SELECT COUNT(*) AS count FROM raw_material_weight_movements",
          )
          .get<{ count: number | string }>(),
      ]);
      return {
        receipts: Number(receipts?.count ?? 0),
        audits: Number(audits?.count ?? 0),
        movements: Number(movements?.count ?? 0),
      };
    };
    const before = await counts();

    await appContext.db.exec(`
      CREATE TRIGGER reject_raw_material_weight_movement
      BEFORE INSERT ON raw_material_weight_movements
      FOR EACH ROW
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'forced weight movement failure'
    `);
    try {
      await warehouse
        .post("/api/raw-material-receipts")
        .send(rawMaterialReceiptPayload({ name: "事务回滚测试钢材" }))
        .expect(500);
    } finally {
      await appContext.db.exec(
        "DROP TRIGGER reject_raw_material_weight_movement",
      );
    }

    expect(await counts()).toEqual(before);
  });

  it("supports future outbound weight movements and immutable reversals", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const session = await warehouse.get("/api/auth/session").expect(200);
    const user = session.body.user as AuthUser;
    const balanceBefore = await getRawMaterialWeightBalance(appContext.db);
    const outbound = await recordRawMaterialWeightMovement(
      appContext.db,
      {
        movementType: "outbound",
        sourceType: "future_shipment",
        sourceId: 9001,
        weightDelta: -0.75,
        reason: "未来出货扣重测试",
      },
      user,
    );
    expect(await getRawMaterialWeightBalance(appContext.db)).toBe(
      balanceBefore - 0.75,
    );
    const reversal = await reverseRawMaterialWeightMovement(
      appContext.db,
      outbound.id,
      user,
    );
    expect(reversal).toMatchObject({
      movementType: "reversal",
      weightDelta: 0.75,
      reversalOfMovementId: outbound.id,
    });
    expect(await getRawMaterialWeightBalance(appContext.db)).toBe(
      balanceBefore,
    );
    await expect(
      reverseRawMaterialWeightMovement(appContext.db, outbound.id, user),
    ).rejects.toThrow("已经冲正");
  });

  it("previews every purchase worksheet and commits only one valid sheet", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const electrician = await signedInAgent("diangong", "diangong123");
    const boss = await signedInAgent("boss", "boss123");
    const workbook = await purchaseWorkbookBuffer();
    const xlsxHeaders = {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "X-File-Name": encodeURIComponent("多表采购.xlsx"),
    };

    await electrician
      .post("/api/inbound/import/preview")
      .set(xlsxHeaders)
      .send(workbook)
      .expect(403);
    await boss
      .post("/api/inbound/import/preview")
      .set(xlsxHeaders)
      .send(workbook)
      .expect(403);
    await warehouse
      .post("/api/inbound/import/preview")
      .set(xlsxHeaders)
      .send(Buffer.alloc(10 * 1024 * 1024 + 1))
      .expect(413);

    const template = await warehouse
      .get("/api/inbound/import/template.xlsx")
      .buffer(true)
      .parse(binaryParser)
      .expect(200);
    const templateWorkbook = new ExcelJS.Workbook();
    await templateWorkbook.xlsx.load(
      Uint8Array.from(template.body as Buffer).buffer,
    );
    expect(templateWorkbook.worksheets[0].getRow(1).values).toEqual([
      undefined,
      ...purchaseImportHeaders,
    ]);

    const previewResponse = await warehouse
      .post("/api/inbound/import/preview")
      .set(xlsxHeaders)
      .send(workbook)
      .expect(200);
    expect(previewResponse.body).toMatchObject({
      originalFilename: "多表采购.xlsx",
      sheetCount: 4,
      sheets: [
        { sheetName: "正确表", status: "ready", summary: { rowCount: 2 } },
        { sheetName: "错误表", status: "invalid" },
        { sheetName: "空表", status: "empty" },
        {
          sheetName: "隐藏重复表",
          hidden: true,
          status: "duplicate",
          duplicateOfSheet: "正确表",
        },
      ],
    });
    expect(previewResponse.body.sheets[1].issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ rowNumber: 2, column: "金额" }),
      ]),
    );

    const validSheet = previewResponse.body.sheets[0] as {
      fingerprint: string;
    };
    await warehouse
      .post("/api/inbound/import/commit?sheetName=正确表")
      .set(xlsxHeaders)
      .set("X-Import-Fingerprint", "0".repeat(64))
      .send(workbook)
      .expect(409);

    const committed = await warehouse
      .post("/api/inbound/import/commit?sheetName=正确表")
      .set(xlsxHeaders)
      .set("X-Import-Fingerprint", validSheet.fingerprint)
      .send(workbook)
      .expect(201);
    expect(committed.body).toMatchObject({
      sheetName: "正确表",
      importedRows: 2,
      totalQuantity: 5,
      totalAmount: 50,
    });

    const batch = await appContext.db
      .prepare(
        "SELECT id, original_filename, sheet_name, row_count FROM purchase_import_batches WHERE fingerprint = ?",
      )
      .get<{
        id: number;
        original_filename: string;
        sheet_name: string;
        row_count: number;
      }>(validSheet.fingerprint);
    expect(batch).toMatchObject({
      original_filename: "多表采购.xlsx",
      sheet_name: "正确表",
      row_count: 2,
    });
    const importedRows = await appContext.db.query<{
      source_row_number: number;
    }>(
      "SELECT source_row_number FROM purchase_import_rows WHERE batch_id = ? ORDER BY source_row_number",
      [batch?.id],
    );
    expect(importedRows.map((row) => Number(row.source_row_number))).toEqual([
      2, 3,
    ]);
    const recentGroups = (
      await warehouse.get("/api/inbound/recent").expect(200)
    ).body as Array<{
      kind: string;
      batchId: number | null;
      originalFilename: string | null;
      sheetName: string | null;
      rowCount: number;
      records: Array<{
        itemName: string;
        sourceRowNumber: number | null;
        sourceQuantity: string | null;
        sourceUnitPrice: string | null;
        sourceAmount: string | null;
      }>;
    }>;
    expect(
      recentGroups.find((group) => group.batchId === Number(batch?.id)),
    ).toMatchObject({
      kind: "excel",
      originalFilename: "多表采购.xlsx",
      sheetName: "正确表",
      rowCount: 2,
      records: [
        {
          itemName: "Excel导入螺栓",
          sourceRowNumber: 2,
          sourceQuantity: "2",
          sourceUnitPrice: "10",
          sourceAmount: "20",
        },
        {
          itemName: "Excel导入螺栓",
          sourceRowNumber: 3,
          sourceQuantity: "3",
          sourceUnitPrice: "10",
          sourceAmount: "30",
        },
      ],
    });
    expect(
      findStock(
        (await warehouse.get("/api/inventory").expect(200)).body,
        "Excel导入螺栓",
      ),
    ).toBe(5);

    const equivalentLegacyWorkbook = legacyPurchaseWorkbookBuffer(
      "旧版同内容",
      purchaseWorkbookDataRows(),
    );
    const legacyHeaders = {
      "Content-Type": "application/vnd.ms-excel",
      "X-File-Name": encodeURIComponent("同内容旧版.xls"),
    };
    const legacyDuplicate = await warehouse
      .post("/api/inbound/import/preview")
      .set(legacyHeaders)
      .send(equivalentLegacyWorkbook)
      .expect(200);
    expect(legacyDuplicate.body.sheets[0]).toMatchObject({
      status: "duplicate",
      fingerprint: validSheet.fingerprint,
      duplicateBatch: { batchId: batch?.id },
    });
    await warehouse
      .post("/api/inbound/import/commit?sheetName=旧版同内容")
      .set(legacyHeaders)
      .set("X-Import-Fingerprint", validSheet.fingerprint)
      .send(equivalentLegacyWorkbook)
      .expect(409);

    await warehouse
      .post("/api/inbound/import/commit?sheetName=正确表")
      .set(xlsxHeaders)
      .set("X-Import-Fingerprint", validSheet.fingerprint)
      .send(workbook)
      .expect(409);
    const batchCount = await appContext.db
      .prepare(
        "SELECT COUNT(*) AS count FROM purchase_import_batches WHERE fingerprint = ?",
      )
      .get<{ count: number | string }>(validSheet.fingerprint);
    expect(Number(batchCount?.count)).toBe(1);
  });

  it("previews and commits a zero-priced purchase import", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const boss = await signedInAgent("boss", "boss123");
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("零价采购");
    sheet.addRow([...purchaseImportHeaders]);
    sheet.addRow([
      "2026-07-05",
      "赠品",
      "批量零价商品",
      "FREE-BATCH-01",
      "件",
      3,
      0,
      0,
      "零价批量入库",
      "赠品供应商",
      0,
    ]);
    sheet.getCell("H2").value = { formula: "G2*F2", result: 0 };
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const headers = {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "X-File-Name": encodeURIComponent("零价采购.xlsx"),
    };

    const preview = await warehouse
      .post("/api/inbound/import/preview")
      .set(headers)
      .send(buffer)
      .expect(200);
    expect(preview.body.sheets[0]).toMatchObject({
      status: "ready",
      issues: [],
      summary: { rowCount: 1, totalQuantity: 3, totalAmount: 0 },
      rows: [
        {
          itemName: "批量零价商品",
          unitPrice: 0,
          totalAmount: 0,
          sourceUnitPrice: "0",
          sourceTotalAmount: "0",
        },
      ],
    });

    const fingerprint = preview.body.sheets[0].fingerprint as string;
    const committed = await warehouse
      .post("/api/inbound/import/commit?sheetName=零价采购")
      .set(headers)
      .set("X-Import-Fingerprint", fingerprint)
      .send(buffer)
      .expect(201);
    expect(committed.body).toMatchObject({
      sheetName: "零价采购",
      importedRows: 1,
      totalQuantity: 3,
      totalAmount: 0,
    });
    expect(
      findStock(
        (await warehouse.get("/api/inventory").expect(200)).body,
        "批量零价商品",
      ),
    ).toBe(3);

    const movement = (
      (await boss.get("/api/movements").expect(200)).body as Array<
        Record<string, unknown>
      >
    ).find((row) => row.itemName === "批量零价商品");
    expect(movement).toMatchObject({
      quantityDelta: 3,
      unitPrice: 0,
      amount: 0,
      costStatus: "valued",
    });

    const purchases = (await boss.get("/api/supplier-purchases").expect(200))
      .body as Array<Record<string, unknown>>;
    expect(
      purchases.find((purchase) => purchase.itemName === "批量零价商品"),
    ).toMatchObject({ quantity: 3, unitPrice: 0, amount: 0 });
  });

  it("keeps high-precision purchase values while using a fallback sku", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const boss = await signedInAgent("boss", "boss123");
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("高精度采购");
    const sourceQuantity = "1.2345678901234567890123456789016";
    const calculationQuantity = "1.234567890123456789012345678902";
    const sourceUnitPrice = "2";
    const sourceAmount = "2.4691357802469135780246913578032";
    const calculationAmount = "2.469135780246913578024691357803";
    sheet.addRow([...purchaseImportHeaders]);
    sheet.addRow([
      "2026-07-04",
      "高精度采购类",
      "高精度导入商品",
      "",
      "千克",
      sourceQuantity,
      sourceUnitPrice,
      sourceAmount,
      "高精度测试",
      "高精度供应商",
      0,
    ]);
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const headers = {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "X-File-Name": encodeURIComponent("高精度采购.xlsx"),
    };

    const preview = await warehouse
      .post("/api/inbound/import/preview")
      .set(headers)
      .send(buffer)
      .expect(200);
    expect(preview.body.sheets[0]).toMatchObject({
      status: "ready",
      rows: [
        {
          sku: "-",
          sourceQuantity,
          sourceUnitPrice,
          sourceTotalAmount: sourceAmount,
        },
      ],
    });

    const fingerprint = preview.body.sheets[0].fingerprint as string;
    const committed = await warehouse
      .post("/api/inbound/import/commit?sheetName=高精度采购")
      .set(headers)
      .set("X-Import-Fingerprint", fingerprint)
      .send(buffer)
      .expect(201);
    expect(committed.body.totalQuantity).toBeCloseTo(Number(sourceQuantity));
    expect(committed.body.totalAmount).toBeCloseTo(Number(sourceAmount));

    const stored = await appContext.db
      .prepare(
        `
        SELECT
          CAST(sm.quantity_delta AS CHAR) AS quantity,
          CAST(sm.amount AS CHAR) AS amount,
          i.sku,
          pir.source_quantity AS sourceQuantity,
          pir.source_unit_price AS sourceUnitPrice,
          pir.source_total_amount AS sourceAmount,
          CAST(pib.total_quantity AS CHAR) AS batchQuantity,
          CAST(pib.total_amount AS CHAR) AS batchAmount
        FROM stock_movements sm
        JOIN items i ON i.id = sm.item_id
        JOIN purchase_import_rows pir ON pir.movement_id = sm.id
        JOIN purchase_import_batches pib ON pib.id = pir.batch_id
        WHERE i.name = ?
        ORDER BY sm.id DESC
        LIMIT 1
      `,
      )
      .get<{
        quantity: number | string;
        amount: number | string;
        sku: string;
        sourceQuantity: string;
        sourceUnitPrice: string;
        sourceAmount: string;
        batchQuantity: number | string;
        batchAmount: number | string;
      }>("高精度导入商品");
    expect(String(stored?.quantity)).toBe(calculationQuantity);
    expect(String(stored?.amount)).toBe(calculationAmount);
    expect(String(stored?.batchQuantity)).toBe(calculationQuantity);
    expect(String(stored?.batchAmount)).toBe(calculationAmount);
    expect(stored).toMatchObject({
      sku: "-",
      sourceQuantity,
      sourceUnitPrice,
      sourceAmount,
    });

    const purchases = (await boss.get("/api/supplier-purchases").expect(200))
      .body as Array<Record<string, unknown>>;
    expect(
      purchases.find((purchase) => purchase.itemName === "高精度导入商品"),
    ).toMatchObject({
      sourceQuantity,
      sourceUnitPrice,
      sourceAmount,
    });
  });

  it("previews and commits a BIFF8 XLS purchase workbook", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const workbook = legacyPurchaseWorkbookBuffer("旧版采购", [
      [
        "2026-07-03",
        "旧版Excel类",
        "旧版Excel导入商品",
        "XLS-01",
        "件",
        4,
        12.5,
        50,
        "旧版文件",
        "旧版Excel供应商",
        0,
      ],
    ]);
    const headers = {
      "Content-Type": "application/vnd.ms-excel",
      "X-File-Name": encodeURIComponent("旧版采购.xls"),
    };

    await warehouse
      .post("/api/inbound/import/preview")
      .set(headers)
      .send(Buffer.alloc(10 * 1024 * 1024 + 1))
      .expect(413);
    await warehouse
      .post("/api/inbound/import/preview")
      .set(headers)
      .send(Buffer.from("日期,名称\n2026-07-03,伪装文件"))
      .expect(400);
    const preview = await warehouse
      .post("/api/inbound/import/preview")
      .set(headers)
      .send(workbook)
      .expect(200);
    expect(preview.body).toMatchObject({
      originalFilename: "旧版采购.xls",
      sheets: [
        {
          sheetName: "旧版采购",
          status: "ready",
          summary: { rowCount: 1, totalQuantity: 4, totalAmount: 50 },
        },
      ],
    });

    const fingerprint = preview.body.sheets[0].fingerprint as string;
    const committed = await warehouse
      .post("/api/inbound/import/commit?sheetName=旧版采购")
      .set(headers)
      .set("X-Import-Fingerprint", fingerprint)
      .send(workbook)
      .expect(201);
    expect(committed.body).toMatchObject({
      sheetName: "旧版采购",
      importedRows: 1,
      totalQuantity: 4,
      totalAmount: 50,
    });
    expect(
      findStock(
        (await warehouse.get("/api/inventory").expect(200)).body,
        "旧版Excel导入商品",
      ),
    ).toBe(4);
    const batch = await appContext.db
      .prepare(
        "SELECT original_filename, sheet_name FROM purchase_import_batches WHERE fingerprint = ?",
      )
      .get<{ original_filename: string; sheet_name: string }>(fingerprint);
    expect(batch).toEqual({
      original_filename: "旧版采购.xls",
      sheet_name: "旧版采购",
    });
  });

  it("rolls back the entire imported sheet when a later row fails", async () => {
    const warehouseDepartment = await appContext.db
      .prepare("SELECT id, name FROM departments WHERE code = 'warehouse'")
      .get<{ id: number; name: string }>();
    const warehouseUser = await appContext.db
      .prepare(
        "SELECT id, display_name FROM users WHERE username = 'warehouse'",
      )
      .get<{ id: number; display_name: string }>();
    const fingerprint = "f".repeat(64);

    await expect(
      commitPurchaseImportSheet(
        appContext.db,
        {
          fingerprint,
          originalFilename: "事务回滚.xlsx",
          sheetName: "失败表",
          rows: [
            {
              rowNumber: 2,
              purchasedAt: "2026-07-01",
              category: "事务测试类",
              itemName: "事务回滚首行商品",
              sku: "TX-01",
              unit: "件",
              quantity: 1,
              unitPrice: 10,
              totalAmount: 10,
              notes: "",
              supplierName: "正常供应商",
              requiresRecycling: false,
            },
            {
              rowNumber: 3,
              purchasedAt: "2026-07-01",
              category: "事务测试类",
              itemName: "事务回滚次行商品",
              sku: "TX-02",
              unit: "件",
              quantity: 0,
              unitPrice: 10,
              totalAmount: 10,
              notes: "",
              supplierName: "正常供应商",
              requiresRecycling: false,
            },
          ],
        },
        {
          id: warehouseUser!.id,
          username: "warehouse",
          displayName: warehouseUser!.display_name,
          role: "staff",
          departmentId: warehouseDepartment!.id,
          departmentName: warehouseDepartment!.name,
        },
      ),
    ).rejects.toThrow();
    const rolledBackBatch = await appContext.db
      .prepare(
        "SELECT COUNT(*) AS count FROM purchase_import_batches WHERE fingerprint = ?",
      )
      .get<{ count: number | string }>(fingerprint);
    const rolledBackItems = await appContext.db
      .prepare(
        "SELECT COUNT(*) AS count FROM items WHERE name IN ('事务回滚首行商品', '事务回滚次行商品')",
      )
      .get<{ count: number | string }>();
    expect(Number(rolledBackBatch?.count)).toBe(0);
    expect(Number(rolledBackItems?.count)).toBe(0);
  });

  it("calculates inventory average price from remaining FIFO cost layers", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");

    const firstInbound = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "FIFO均价商品",
          quantity: 10,
          totalAmount: 100,
          purchasedAt: "2026-07-01",
        }),
      )
      .expect(201);

    const consume = await warehouse
      .post("/api/outbound")
      .send({
        itemId: firstInbound.body.itemId,
        quantity: 8,
        mode: "consume",
        usagePersonName: "FIFO测试",
        outboundAt: "2026-07-02",
      })
      .expect(201);
    expect(consume.body).toMatchObject({
      flowType: "consume",
      amount: -80,
      transactionAmountDelta: -80,
      businessType: "consume",
      valueScope: "external_out",
    });

    await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemId: firstInbound.body.itemId,
          quantity: 5,
          totalAmount: 75,
          purchasedAt: "2026-07-03",
        }),
      )
      .expect(201);

    const inventory = await warehouse.get("/api/inventory").expect(200);
    const item = inventory.body.find(
      (row: { id: number }) => row.id === firstInbound.body.itemId,
    );
    expect(item).toMatchObject({
      stock: 7,
      inboundAveragePrice: 13.57,
    });
  });

  it("rejects changing a stocked recyclable item during inbound without side effects", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const itemName = "入库回收校验需回收";
    const conflictSupplier = "回收冲突不应创建的供应商";

    const firstInbound = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName,
          sku: "RECYCLE-REQUIRED",
          quantity: 2,
          totalAmount: 20,
          requiresRecycling: true,
        }),
      )
      .expect(201);

    const conflict = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName,
          sku: "RECYCLE-REQUIRED",
          quantity: 3,
          totalAmount: 30,
          supplierName: conflictSupplier,
          requiresRecycling: false,
        }),
      )
      .expect(409);
    expect(conflict.body.error).toBe(
      "该商品在商品维护中设置为需要回收，入库时必须勾选“需要回收”；如需修改，请前往商品维护。",
    );

    const item = (
      (await warehouse.get("/api/items").expect(200)).body as Array<{
        id: number;
        requiresRecycling: boolean;
      }>
    ).find((row) => row.id === firstInbound.body.itemId);
    expect(item?.requiresRecycling).toBe(true);
    expect(
      findStock(
        (await warehouse.get("/api/inventory").expect(200)).body,
        itemName,
      ),
    ).toBe(2);

    const movementCount = await appContext.db
      .prepare(
        "SELECT COUNT(*) AS count FROM stock_movements WHERE item_id = ?",
      )
      .get<{ count: number | string }>(firstInbound.body.itemId);
    expect(Number(movementCount?.count)).toBe(1);
    const supplierCount = await appContext.db
      .prepare("SELECT COUNT(*) AS count FROM suppliers WHERE name = ?")
      .get<{ count: number | string }>(conflictSupplier);
    expect(Number(supplierCount?.count)).toBe(0);

    await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName,
          sku: "RECYCLE-REQUIRED",
          quantity: 3,
          totalAmount: 30,
          requiresRecycling: true,
        }),
      )
      .expect(201);
    expect(
      findStock(
        (await warehouse.get("/api/inventory").expect(200)).body,
        itemName,
      ),
    ).toBe(5);
  });

  it("rejects recyclable inbound for a stocked non-recyclable item by identity or item id", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const itemName = "入库回收校验无需回收";

    const firstInbound = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName,
          sku: "RECYCLE-NONE",
          quantity: 2,
          totalAmount: 20,
          requiresRecycling: false,
        }),
      )
      .expect(201);

    const byIdentity = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName,
          sku: "RECYCLE-NONE",
          requiresRecycling: true,
        }),
      )
      .expect(409);
    expect(byIdentity.body.error).toBe(
      "该商品在商品维护中设置为无需回收，入库时请取消勾选“需要回收”；如需修改，请前往商品维护。",
    );

    const byItemId = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemId: firstInbound.body.itemId,
          requiresRecycling: true,
        }),
      )
      .expect(409);
    expect(byItemId.body.error).toBe(byIdentity.body.error);

    const inventory = await warehouse.get("/api/inventory").expect(200);
    expect(findStock(inventory.body, itemName)).toBe(2);
    expect(
      inventory.body.find(
        (row: { id: number }) => row.id === firstInbound.body.itemId,
      ),
    ).toMatchObject({ requiresRecycling: false });
  });

  it("restores a zero-stock soft-deleted item without changing its recycling attribute", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");

    const firstInbound = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "归零后重新入库商品",
          sku: "RESTORE",
          quantity: 3,
          totalAmount: 30,
          purchasedAt: "2026-07-01",
          requiresRecycling: true,
        }),
      )
      .expect(201);

    await warehouse
      .post("/api/outbound")
      .send({
        itemId: firstInbound.body.itemId,
        quantity: 3,
        mode: "consume",
        usagePersonName: "恢复测试",
        outboundAt: "2026-07-02",
      })
      .expect(201);

    expect(
      (await warehouse.get("/api/inventory").expect(200)).body,
    ).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: firstInbound.body.itemId }),
      ]),
    );

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("零库存回收冲突");
    sheet.addRow([...purchaseImportHeaders]);
    sheet.addRow([
      "2026-07-03",
      "电器类",
      "归零后重新入库商品",
      "RESTORE",
      "件",
      2,
      12,
      24,
      "",
      "零库存冲突Excel供应商",
      0,
    ]);
    const workbookBuffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const workbookHeaders = {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "X-File-Name": encodeURIComponent("零库存回收冲突.xlsx"),
    };
    const preview = await warehouse
      .post("/api/inbound/import/preview")
      .set(workbookHeaders)
      .send(workbookBuffer)
      .expect(200);
    expect(preview.body.sheets[0]).toMatchObject({ status: "invalid" });
    expect(preview.body.sheets[0].issues).toContainEqual(
      expect.objectContaining({
        rowNumber: 2,
        column: "回收属性",
        severity: "error",
        message:
          "该商品在商品维护中设置为需要回收，请填写 1；如需修改，请前往商品维护",
      }),
    );

    const warehouseDepartment = await appContext.db
      .prepare("SELECT id, name FROM departments WHERE code = 'warehouse'")
      .get<{ id: number; name: string }>();
    const warehouseUser = await appContext.db
      .prepare(
        "SELECT id, display_name FROM users WHERE username = 'warehouse'",
      )
      .get<{ id: number; display_name: string }>();
    const conflictFingerprint = "d".repeat(64);
    await expect(
      commitPurchaseImportSheet(
        appContext.db,
        {
          fingerprint: conflictFingerprint,
          originalFilename: "绕过预览.xlsx",
          sheetName: "零库存回收冲突",
          rows: [
            {
              rowNumber: 2,
              purchasedAt: "2026-07-03",
              category: "电器类",
              itemName: "归零后重新入库商品",
              sku: "RESTORE",
              unit: "件",
              quantity: 2,
              unitPrice: 12,
              totalAmount: 24,
              notes: "",
              supplierName: "零库存冲突Excel供应商",
              requiresRecycling: false,
            },
          ],
        },
        {
          id: warehouseUser!.id,
          username: "warehouse",
          displayName: warehouseUser!.display_name,
          role: "staff",
          departmentId: warehouseDepartment!.id,
          departmentName: warehouseDepartment!.name,
        },
      ),
    ).rejects.toThrow("商品维护");
    const rolledBackBatch = await appContext.db
      .prepare(
        "SELECT COUNT(*) AS count FROM purchase_import_batches WHERE fingerprint = ?",
      )
      .get<{ count: number | string }>(conflictFingerprint);
    expect(Number(rolledBackBatch?.count)).toBe(0);
    const conflictSupplier = await appContext.db
      .prepare("SELECT COUNT(*) AS count FROM suppliers WHERE name = ?")
      .get<{ count: number | string }>("零库存冲突Excel供应商");
    expect(Number(conflictSupplier?.count)).toBe(0);

    const conflict = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "归零后重新入库商品",
          sku: "RESTORE",
          quantity: 2,
          totalAmount: 24,
          purchasedAt: "2026-07-03",
          requiresRecycling: false,
        }),
      )
      .expect(409);
    expect(conflict.body.error).toContain("商品维护");

    expect(
      (await warehouse.get("/api/inventory").expect(200)).body,
    ).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: firstInbound.body.itemId }),
      ]),
    );

    const restoredInbound = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "归零后重新入库商品",
          sku: "RESTORE",
          quantity: 2,
          totalAmount: 24,
          purchasedAt: "2026-07-03",
          requiresRecycling: true,
        }),
      )
      .expect(201);
    expect(restoredInbound.body.itemId).toBe(firstInbound.body.itemId);

    expect((await warehouse.get("/api/inventory").expect(200)).body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: firstInbound.body.itemId,
          name: "归零后重新入库商品",
          sku: "RESTORE",
          stock: 2,
          requiresRecycling: true,
        }),
      ]),
    );

    const boss = await signedInAgent("boss", "boss123");
    const movements = (
      (await boss.get("/api/movements").expect(200)).body as Array<{
        itemId: number;
        flowType: string;
        quantityDelta: number;
      }>
    ).filter((movement) => movement.itemId === firstInbound.body.itemId);
    expect(movements).toHaveLength(3);
    expect(movements).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          flowType: "manual_inbound",
          quantityDelta: 3,
        }),
        expect.objectContaining({ flowType: "consume", quantityDelta: -3 }),
        expect.objectContaining({
          flowType: "manual_inbound",
          quantityDelta: 2,
        }),
      ]),
    );
  });

  it("transfers warehouse stock to a department and lets that department consume it", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const electrician = await signedInAgent("diangong", "diangong123");
    const departments = (await warehouse.get("/api/departments").expect(200))
      .body as Array<{ id: number; name: string }>;
    const electricianDepartment = departments.find(
      (department) => department.name === "电工组",
    );
    expect(electricianDepartment).toBeTruthy();

    const inventoryBefore = await warehouse.get("/api/inventory").expect(200);
    const breaker = inventoryBefore.body.find(
      (row: { name: string }) => row.name === "断路器",
    );
    expect(breaker).toBeTruthy();

    const transfer = await warehouse
      .post("/api/outbound")
      .send({
        itemId: breaker.id,
        quantity: 1.25,
        mode: "transfer",
        toDepartmentId: electricianDepartment?.id,
        outboundAt: "2026-07-08",
        notes: "电工领料",
      })
      .expect(201);
    expect(transfer.body).toMatchObject({
      departmentName: "库房",
      relatedDepartmentName: "电工组",
      flowType: "transfer_out",
      quantityDelta: -1.25,
    });

    expect(
      findStock(
        (await warehouse.get("/api/inventory").expect(200)).body,
        "断路器",
      ),
    ).toBe(8.75);
    expect(
      findStock(
        (await electrician.get("/api/inventory").expect(200)).body,
        "断路器",
      ),
    ).toBe(1.25);
    const warehouseItems = (await warehouse.get("/api/items").expect(200)).body;
    const electricianItems = (await electrician.get("/api/items").expect(200))
      .body;
    const warehouseBreaker = warehouseItems.find(
      (row: { name: string }) => row.name === "断路器",
    );
    const electricianBreaker = electricianItems.find(
      (row: { name: string }) => row.name === "断路器",
    );
    expect(warehouseBreaker).toMatchObject({
      departmentName: "库房",
      sku: "DZ47",
    });
    expect(electricianBreaker).toMatchObject({
      departmentName: "电工组",
      sku: "DZ47",
    });
    expect(electricianBreaker.id).not.toBe(warehouseBreaker.id);
    await warehouse.delete(`/api/items/${warehouseBreaker.id}`).expect(409);
    await electrician.delete(`/api/items/${warehouseBreaker.id}`).expect(403);

    await electrician
      .post("/api/outbound")
      .send({
        itemId: electricianBreaker.id,
        quantity: 1,
        mode: "consume",
        usagePersonName: "张三",
        outboundAt: "2026-07-08",
      })
      .expect(201);
    expect(
      findStock(
        (await electrician.get("/api/inventory").expect(200)).body,
        "断路器",
      ),
    ).toBe(0.25);
  });

  it("consumes and recovers decimal quantities without FIFO residue", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const inbound = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "小数出库测试商品",
          sku: "DECIMAL-OUTBOUND",
          quantity: 1,
          totalAmount: 10,
          requiresRecycling: true,
        }),
      )
      .expect(201);
    await appContext.db
      .prepare(
        `UPDATE stock_movements
         SET quantity_delta = ?, amount = ?
         WHERE item_id = ? AND flow_type = 'manual_inbound'`,
      )
      .run("0.3", "3", inbound.body.itemId);

    await warehouse
      .post("/api/outbound")
      .send({
        itemId: inbound.body.itemId,
        quantity: 0.0001,
        mode: "consume",
        usagePersonName: "小数测试人",
      })
      .expect(400);
    await expect(stockForItem(inbound.body.itemId)).resolves.toBe(0.3);

    for (const quantity of [0.1, 0.2]) {
      await warehouse
        .post("/api/outbound")
        .send({
          itemId: inbound.body.itemId,
          quantity,
          mode: "consume",
          usagePersonName: "小数测试人",
          outboundAt: "2026-08-02",
        })
        .expect(201);
    }
    await expect(stockForItem(inbound.body.itemId)).resolves.toBe(0);

    const outboundMovements = await appContext.db
      .prepare(
        `SELECT quantity_delta AS quantityDelta, amount
         FROM stock_movements
         WHERE item_id = ? AND flow_type = 'consume'
         ORDER BY id`,
      )
      .all<{ quantityDelta: number | string; amount: number | string | null }>(
        inbound.body.itemId,
      );
    expect(
      outboundMovements.map((movement) => ({
        quantityDelta: Number(movement.quantityDelta),
        amount: movement.amount === null ? null : Number(movement.amount),
      })),
    ).toEqual([
      { quantityDelta: -0.1, amount: -1 },
      { quantityDelta: -0.2, amount: -2 },
    ]);

    const pendingRecords = (
      await warehouse.get("/api/recycling-records").expect(200)
    ).body.filter(
      (record: { itemId: number }) => record.itemId === inbound.body.itemId,
    ) as Array<{ id: number; quantity: number }>;
    expect(pendingRecords).toEqual([
      expect.objectContaining({ quantity: 0.3 }),
    ]);

    await warehouse
      .post("/api/recycling-records/recover-group")
      .send({
        recordIds: pendingRecords.map((record) => record.id),
        quantity: 0.15,
        recoveredAt: "2026-08-03",
      })
      .expect(200);
    const partiallyPending = (
      await warehouse.get("/api/recycling-records").expect(200)
    ).body.filter(
      (record: { itemId: number }) => record.itemId === inbound.body.itemId,
    ) as Array<{ id: number; quantity: number }>;
    expect(
      partiallyPending.reduce((sum, record) => sum + record.quantity, 0),
    ).toBeCloseTo(0.15, 10);

    for (const record of partiallyPending) {
      await warehouse
        .post(`/api/recycling-records/${record.id}/recover`)
        .send({ quantity: record.quantity, recoveredAt: "2026-08-03" })
        .expect(200);
    }
    expect(
      (await warehouse.get("/api/recycling-records").expect(200)).body.filter(
        (record: { itemId: number }) => record.itemId === inbound.body.itemId,
      ),
    ).toHaveLength(0);
  });

  it("transfers FIFO cost and supplier batches to the receiving department", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const electrician = await signedInAgent("diangong", "diangong123");
    const boss = await signedInAgent("boss", "boss123");
    const departments = (await warehouse.get("/api/departments").expect(200))
      .body as Array<{ id: number; name: string }>;
    const electricianDepartment = departments.find(
      (department) => department.name === "电工组",
    );

    const firstInbound = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "FIFO调拨商品",
          sku: "FIFO-TRANSFER",
          quantity: 10,
          totalAmount: 100,
          supplierName: "供应商甲",
          purchasedAt: "2026-07-01",
        }),
      )
      .expect(201);
    await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemId: firstInbound.body.itemId,
          quantity: 10,
          totalAmount: 50,
          supplierName: "供应商乙",
          purchasedAt: "2026-07-02",
        }),
      )
      .expect(201);
    await warehouse
      .post("/api/outbound")
      .send({
        itemId: firstInbound.body.itemId,
        quantity: 15,
        mode: "transfer",
        toDepartmentId: electricianDepartment?.id,
      })
      .expect(201);

    const receivingItem = (
      await electrician.get("/api/inventory").expect(200)
    ).body.find((row: { name: string }) => row.name === "FIFO调拨商品");
    expect(receivingItem).toMatchObject({
      stock: 15,
      inboundAveragePrice: 8.33,
    });
    expect(
      (await warehouse.get("/api/inventory").expect(200)).body.find(
        (row: { id: number }) => row.id === firstInbound.body.itemId,
      ),
    ).toMatchObject({
      stock: 5,
      inboundAveragePrice: 5,
    });

    const receivingTransfers = (
      (await boss.get("/api/movements").expect(200)).body as Array<{
        itemId: number;
        flowType: string;
        quantityDelta: number;
        supplierName: string | null;
        amount: number | null;
        transactionId: number;
      }>
    ).filter(
      (movement) =>
        movement.itemId === receivingItem.id &&
        movement.flowType === "transfer_in",
    );
    expect(receivingTransfers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          quantityDelta: 10,
          supplierName: "供应商甲",
          amount: 100,
        }),
        expect.objectContaining({
          quantityDelta: 5,
          supplierName: "供应商乙",
          amount: 25,
        }),
      ]),
    );

    const transferTransactionId = receivingTransfers[0].transactionId;
    const transferTransactionRows = (
      (await boss.get("/api/movements").expect(200)).body as Array<{
        transactionId: number | null;
        amount: number | null;
        transactionAmountDelta: number | null;
      }>
    ).filter((movement) => movement.transactionId === transferTransactionId);
    expect(transferTransactionRows).toHaveLength(4);
    expect(
      transferTransactionRows.reduce(
        (sum, movement) => sum + Number(movement.amount),
        0,
      ),
    ).toBe(0);
    expect(
      transferTransactionRows.every(
        (movement) => movement.transactionAmountDelta === 0,
      ),
    ).toBe(true);

    const consume = await electrician
      .post("/api/outbound")
      .send({
        itemId: receivingItem.id,
        quantity: 10,
        mode: "consume",
        usagePersonName: "FIFO测试",
      })
      .expect(201);
    expect(consume.body).toMatchObject({
      amount: -100,
      transactionAmountDelta: -100,
    });
    expect(
      (await electrician.get("/api/inventory").expect(200)).body.find(
        (row: { id: number }) => row.id === receivingItem.id,
      ),
    ).toMatchObject({
      stock: 5,
      inboundAveragePrice: 5,
    });
  });

  it("synchronizes warehouse item details while preserving the receiving department minimum stock", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const electrician = await signedInAgent("diangong", "diangong123");
    const departments = (await warehouse.get("/api/departments").expect(200))
      .body as Array<{ id: number; name: string }>;
    const electricianDepartment = departments.find(
      (department) => department.name === "电工组",
    );
    const inbound = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "调拨主数据同步商品",
          sku: "SYNC",
          quantity: 2,
          totalAmount: 20,
          requiresRecycling: true,
        }),
      )
      .expect(201);
    await warehouse
      .post("/api/outbound")
      .send({
        itemId: inbound.body.itemId,
        quantity: 1,
        mode: "transfer",
        toDepartmentId: electricianDepartment?.id,
      })
      .expect(201);

    await warehouse
      .post("/api/items")
      .send({
        id: inbound.body.itemId,
        category: "电器类",
        name: "调拨主数据同步商品",
        sku: "SYNC",
        unit: "件",
        minStock: 9,
        requiresRecycling: false,
        notes: "库房备注",
      })
      .expect(201);
    const receivingItem = (
      await electrician.get("/api/items").expect(200)
    ).body.find((row: { name: string }) => row.name === "调拨主数据同步商品");
    await electrician
      .post("/api/items")
      .send({
        id: receivingItem.id,
        category: "电器类",
        name: "调拨主数据同步商品",
        sku: "SYNC",
        unit: "件",
        minStock: 2,
        requiresRecycling: true,
        notes: "部门备注",
      })
      .expect(201);
    await warehouse
      .post("/api/outbound")
      .send({
        itemId: inbound.body.itemId,
        quantity: 1,
        mode: "transfer",
        toDepartmentId: electricianDepartment?.id,
      })
      .expect(201);

    expect(
      (await electrician.get("/api/items").expect(200)).body.find(
        (row: { id: number }) => row.id === receivingItem.id,
      ),
    ).toMatchObject({
      minStock: 2,
      requiresRecycling: false,
      notes: "库房备注",
    });
  });

  it("calculates FIFO costs for pure-consumption production without exposing them to staff", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const electrician = await signedInAgent("diangong", "diangong123");
    const boss = await signedInAgent("boss", "boss123");
    const departments = (await warehouse.get("/api/departments").expect(200))
      .body as Array<{ id: number; name: string }>;
    const electricianDepartment = departments.find(
      (department) => department.name === "电工组",
    );

    const firstInbound = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "FIFO制作成本材料",
          sku: "FIFO-PRODUCTION",
          quantity: 5,
          totalAmount: 50,
          purchasedAt: "2026-07-01",
        }),
      )
      .expect(201);
    await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemId: firstInbound.body.itemId,
          quantity: 5,
          totalAmount: 100,
          purchasedAt: "2026-07-02",
        }),
      )
      .expect(201);
    await warehouse
      .post("/api/outbound")
      .send({
        itemId: firstInbound.body.itemId,
        quantity: 10,
        mode: "transfer",
        toDepartmentId: electricianDepartment?.id,
      })
      .expect(201);
    const material = (
      await electrician.get("/api/inventory").expect(200)
    ).body.find((row: { name: string }) => row.name === "FIFO制作成本材料");

    const finishedGoodsBefore = await tableRowCount("finished_goods");
    const finishedMovementsBefore = await tableRowCount(
      "finished_good_movements",
    );
    await createAndConfirmProductOutbound(electrician, {
      productName: "FIFO成本成品",
      projectName: "成本测试",
      finishedQuantity: 2,
      components: [{ itemId: material.id, quantity: 6 }],
    });

    const bossRecord = (
      await boss.get("/api/product-outbounds").expect(200)
    ).body.find(
      (row: { productName: string }) => row.productName === "FIFO成本成品",
    );
    expect(bossRecord).toMatchObject({ costAmount: 70 });
    const staffRecord = (
      await electrician.get("/api/product-outbounds").expect(200)
    ).body.find(
      (row: { productName: string }) => row.productName === "FIFO成本成品",
    );
    expect(staffRecord).not.toHaveProperty("costAmount");

    const productionMovement = (
      (await boss.get("/api/movements").expect(200)).body as Array<
        Record<string, unknown>
      >
    ).find(
      (movement) =>
        movement.itemId === material.id &&
        movement.businessType === "production",
    );
    expect(productionMovement).toMatchObject({
      amount: -70,
      transactionAmountDelta: -70,
      valueScope: "external_out",
      relatedDepartmentName: null,
    });
    expect(productionMovement).not.toHaveProperty("companyAmountDelta");
    expect(
      (await electrician.get("/api/inventory").expect(200)).body.find(
        (row: { id: number }) => row.id === material.id,
      ),
    ).toMatchObject({ stock: 4, reservedStock: 0, availableStock: 4 });
    await expect(tableRowCount("finished_goods")).resolves.toBe(
      finishedGoodsBefore,
    );
    await expect(tableRowCount("finished_good_movements")).resolves.toBe(
      finishedMovementsBefore,
    );
  });

  it("restores a soft-deleted department item when the warehouse re-purchases and transfers it again", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const electrician = await signedInAgent("diangong", "diangong123");
    const departments = (await warehouse.get("/api/departments").expect(200))
      .body as Array<{ id: number; name: string }>;
    const electricianDepartment = departments.find(
      (department) => department.name === "电工组",
    );
    expect(electricianDepartment).toBeDefined();

    const firstInbound = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "归零后再次调拨商品",
          sku: "RESTORE-TRANSFER",
          quantity: 1,
          totalAmount: 10,
        }),
      )
      .expect(201);
    await warehouse
      .post("/api/outbound")
      .send({
        itemId: firstInbound.body.itemId,
        quantity: 1,
        mode: "transfer",
        toDepartmentId: electricianDepartment?.id,
      })
      .expect(201);

    const transferredItem = (
      await electrician.get("/api/inventory").expect(200)
    ).body.find((row: { name: string }) => row.name === "归零后再次调拨商品");
    await electrician
      .post("/api/outbound")
      .send({
        itemId: transferredItem.id,
        quantity: 1,
        mode: "consume",
        usagePersonName: "测试使用人",
      })
      .expect(201);
    expect(
      (await warehouse.get("/api/inventory").expect(200)).body,
    ).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: firstInbound.body.itemId }),
      ]),
    );
    expect(
      (await electrician.get("/api/inventory").expect(200)).body,
    ).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: transferredItem.id }),
      ]),
    );

    const secondInbound = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "归零后再次调拨商品",
          sku: "RESTORE-TRANSFER",
          quantity: 2,
          totalAmount: 20,
        }),
      )
      .expect(201);
    expect(secondInbound.body.itemId).toBe(firstInbound.body.itemId);
    await warehouse
      .post("/api/outbound")
      .send({
        itemId: secondInbound.body.itemId,
        quantity: 1,
        mode: "transfer",
        toDepartmentId: electricianDepartment?.id,
      })
      .expect(201);

    const restoredItem = (
      await electrician.get("/api/inventory").expect(200)
    ).body.find((row: { name: string }) => row.name === "归零后再次调拨商品");
    expect(restoredItem).toMatchObject({ id: transferredItem.id, stock: 1 });
  });

  it("lists inventory when stock is nonzero or minimum stock is positive", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");

    const historicalItemName = "零库存显示规则历史商品";
    const historicalInbound = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: historicalItemName,
          sku: "ZERO-VISIBILITY-HISTORY",
          quantity: 1,
          totalAmount: 10,
        }),
      )
      .expect(201);

    expect((await warehouse.get("/api/inventory").expect(200)).body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: historicalInbound.body.itemId,
          stock: 1,
          minStock: 0,
        }),
      ]),
    );

    await warehouse
      .post("/api/items")
      .send({
        id: historicalInbound.body.itemId,
        category: "电器类",
        name: historicalItemName,
        sku: "ZERO-VISIBILITY-HISTORY",
        unit: "件",
        minStock: 2,
      })
      .expect(201);
    await warehouse
      .post("/api/outbound")
      .send({
        itemId: historicalInbound.body.itemId,
        quantity: 1,
        mode: "consume",
        usagePersonName: "零库存显示规则测试",
      })
      .expect(201);

    expect((await warehouse.get("/api/inventory").expect(200)).body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: historicalInbound.body.itemId,
          stock: 0,
          minStock: 2,
          lowStock: 1,
        }),
      ]),
    );

    const thresholdOnlyItem = await warehouse
      .post("/api/items")
      .send({
        category: "电器类",
        name: "零流水最低库存商品",
        sku: "ZERO-VISIBILITY-THRESHOLD",
        unit: "件",
        minStock: 3,
      })
      .expect(201);
    expect((await warehouse.get("/api/inventory").expect(200)).body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: thresholdOnlyItem.body.id,
          stock: 0,
          minStock: 3,
          lowStock: 1,
        }),
      ]),
    );

    await warehouse
      .post("/api/items")
      .send({
        id: historicalInbound.body.itemId,
        category: "电器类",
        name: historicalItemName,
        sku: "ZERO-VISIBILITY-HISTORY",
        unit: "件",
        minStock: 0,
      })
      .expect(201);

    expect(
      (await warehouse.get("/api/inventory").expect(200)).body,
    ).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: historicalInbound.body.itemId }),
      ]),
    );
    expect((await warehouse.get("/api/items").expect(200)).body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: historicalInbound.body.itemId,
          minStock: 0,
        }),
      ]),
    );

    const inventoryExport = await warehouse
      .get("/api/export/inventory.xlsx")
      .buffer(true)
      .parse(binaryParser)
      .expect(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(
      Uint8Array.from(inventoryExport.body as Buffer).buffer,
    );
    const exportedItemNames = workbook.worksheets[0]
      .getColumn(2)
      .values.map(String);
    expect(exportedItemNames).not.toContain(historicalItemName);
    expect(exportedItemNames).toContain("零流水最低库存商品");
  });

  it("only deletes zero-stock items when minimum stock is zero", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");

    const deletable = await warehouse
      .post("/api/items")
      .send({
        category: "测试类",
        name: "零库存可删",
        sku: "",
        unit: "件",
        minStock: 0,
      })
      .expect(201);
    await warehouse.delete(`/api/items/${deletable.body.id}`).expect(200);
    expect((await warehouse.get("/api/items").expect(200)).body).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: deletable.body.id }),
      ]),
    );
    expect(
      (await warehouse.get("/api/inventory").expect(200)).body,
    ).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: deletable.body.id }),
      ]),
    );

    const protectedItem = await warehouse
      .post("/api/items")
      .send({
        category: "测试类",
        name: "零库存保留",
        sku: "",
        unit: "件",
        minStock: 1,
      })
      .expect(201);
    await warehouse.delete(`/api/items/${protectedItem.body.id}`).expect(409);
    expect((await warehouse.get("/api/items").expect(200)).body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: protectedItem.body.id, minStock: 1 }),
      ]),
    );

    await warehouse
      .post("/api/items")
      .send({
        id: protectedItem.body.id,
        category: "测试类",
        name: "零库存保留",
        sku: "",
        unit: "件",
        minStock: 0,
      })
      .expect(201);
    await warehouse.delete(`/api/items/${protectedItem.body.id}`).expect(200);
  });

  it("allows boss to view all inventory and blocks boss writes", async () => {
    const boss = await signedInAgent("boss", "boss123");
    const inventory = await boss.get("/api/inventory").expect(200);
    expect(findStock(inventory.body, "断路器")).toBe(9);
    const departments = (await boss.get("/api/departments").expect(200))
      .body as Array<{ id: number; name: string }>;
    const electricianDepartment = departments.find(
      (department) => department.name === "电工组",
    );
    expect(electricianDepartment).toBeDefined();
    const inventoryExport = await boss
      .get(
        `/api/export/inventory.xlsx?departmentId=${electricianDepartment?.id}`,
      )
      .expect(200);
    expect(inventoryExport.headers["content-disposition"]).toContain(
      encodeURIComponent("电工组_库存总览.xlsx"),
    );

    await boss
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "老板写入测试",
          quantity: 1,
          totalAmount: 1,
        }),
      )
      .expect(403);
    await boss
      .post("/api/items")
      .send({ category: "电器类", name: "老板商品", sku: "", unit: "件" })
      .expect(403);

    await boss.get("/api/movements").expect(200);
    const staff = await signedInAgent("diangong", "diangong123");
    await staff.get("/api/movements").expect(403);
  });

  it("returns boss-only cross-department item flow with transaction balances and deleted history", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const electrician = await signedInAgent("diangong", "diangong123");
    const hydraulic = await signedInAgent("yeya", "yeya123");
    const boss = await signedInAgent("boss", "boss123");
    const departments = (await boss.get("/api/departments").expect(200))
      .body as Array<{ id: number; name: string }>;
    const electricianDepartment = departments.find(
      (department) => department.name === "电工组",
    );
    const hydraulicDepartment = departments.find(
      (department) => department.name === "液压组",
    );

    const warehouseInbound = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "跨部门流水商品",
          sku: "FLOW-001",
          unit: "台",
          quantity: 17,
          totalAmount: 1700,
          requiresRecycling: true,
          purchasedAt: "2026-07-10",
        }),
      )
      .expect(201);
    const transfer = await warehouse
      .post("/api/outbound")
      .send({
        itemId: warehouseInbound.body.itemId,
        quantity: 5,
        mode: "transfer",
        toDepartmentId: electricianDepartment?.id,
        outboundAt: "2026-07-11",
      })
      .expect(201);
    const electricianItem = (
      (await electrician.get("/api/inventory").expect(200)).body as Array<{
        id: number;
        name: string;
      }>
    ).find((item) => item.name === "跨部门流水商品");
    await electrician
      .post("/api/items")
      .send({
        id: electricianItem?.id,
        category: "电器类",
        name: "跨部门流水商品",
        sku: "FLOW-001",
        unit: "台",
        minStock: 0,
        requiresRecycling: false,
      })
      .expect(201);
    await warehouse
      .post("/api/outbound")
      .send({
        itemId: warehouseInbound.body.itemId,
        quantity: 2,
        mode: "transfer",
        toDepartmentId: hydraulicDepartment?.id,
        outboundAt: "2026-07-12",
      })
      .expect(201);
    const deletedItem = await appContext.db
      .prepare(
        "SELECT id FROM items WHERE department_id = ? AND name = ? AND sku = ? AND unit = ?",
      )
      .get<{ id: number }>(
        hydraulicDepartment?.id,
        "跨部门流水商品",
        "FLOW-001",
        "台",
      );
    expect(deletedItem).toBeDefined();
    await hydraulic
      .post("/api/outbound")
      .send({
        itemId: deletedItem?.id,
        quantity: 2,
        mode: "consume",
        usagePersonName: "历史测试",
        outboundAt: "2026-07-13",
      })
      .expect(201);
    await appContext.db
      .prepare("UPDATE items SET deleted_at = UTC_TIMESTAMP() WHERE id = ?")
      .run(deletedItem?.id);

    await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "跨部门流水商品",
          sku: "FLOW-001",
          unit: "套",
          quantity: 40,
          totalAmount: 4000,
          purchasedAt: "2026-07-14",
        }),
      )
      .expect(201);
    await warehouse
      .get(`/api/inventory/${warehouseInbound.body.itemId}/movements`)
      .expect(403);
    const response = await boss
      .get(`/api/inventory/${warehouseInbound.body.itemId}/movements`)
      .expect(200);

    expect(response.body).toMatchObject({
      item: {
        category: "电器类",
        name: "跨部门流水商品",
        sku: "FLOW-001",
        unit: "台",
      },
      totalStock: 15,
      totalReservedStock: 0,
      totalAvailableStock: 15,
      recyclingStatus: "mixed",
    });
    expect(response.body.departments).toEqual([
      expect.objectContaining({
        departmentName: "库房",
        stock: 10,
        requiresRecycling: true,
      }),
      expect.objectContaining({
        departmentName: "电工组",
        stock: 5,
        requiresRecycling: false,
      }),
    ]);
    expect(response.body.movements).toHaveLength(6);
    expect(response.body.movements).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          itemId: deletedItem?.id,
          flowType: "transfer_in",
        }),
        expect.objectContaining({
          itemId: deletedItem?.id,
          flowType: "consume",
        }),
      ]),
    );
    expect(
      response.body.movements.every(
        (movement: { sku: string; unit: string }) =>
          movement.sku === "FLOW-001" && movement.unit === "台",
      ),
    ).toBe(true);
    const transferRows = response.body.movements.filter(
      (movement: { transactionId: number | null }) =>
        movement.transactionId === transfer.body.transactionId,
    );
    expect(transferRows).toHaveLength(2);
    expect(
      transferRows.map(
        (movement: { companyStockAfter: number }) => movement.companyStockAfter,
      ),
    ).toEqual([17, 17]);
  });

  it("creates one atomic batch of direct-use outbounds with shared fields", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const recyclable = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "批量直接使用需回收",
          sku: "BATCH-CONSUME-R",
          quantity: 5,
          totalAmount: 50,
          requiresRecycling: true,
        }),
      )
      .expect(201);
    const regular = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "批量直接使用普通商品",
          sku: "BATCH-CONSUME-N",
          quantity: 7,
          totalAmount: 70,
          requiresRecycling: false,
        }),
      )
      .expect(201);

    const response = await warehouse
      .post("/api/outbound/batch")
      .send({
        items: [
          { itemId: recyclable.body.itemId, quantity: 1.25 },
          { itemId: regular.body.itemId, quantity: 2.5 },
        ],
        mode: "consume",
        usagePersonName: "批量使用人",
        outboundAt: "2026-08-01",
        notes: "批量直接使用备注",
      })
      .expect(201);

    expect(response.body).toHaveLength(2);
    expect(response.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          itemId: recyclable.body.itemId,
          flowType: "consume",
          quantityDelta: -1.25,
          reason: "批量使用人",
          notes: "批量直接使用备注",
        }),
        expect.objectContaining({
          itemId: regular.body.itemId,
          flowType: "consume",
          quantityDelta: -2.5,
          reason: "批量使用人",
        }),
      ]),
    );
    await expect(stockForItem(recyclable.body.itemId)).resolves.toBe(3.75);
    await expect(stockForItem(regular.body.itemId)).resolves.toBe(4.5);
    expect(
      (await warehouse.get("/api/recycling-records").expect(200)).body,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          itemId: recyclable.body.itemId,
          usagePersonName: "批量使用人",
          quantity: 1.25,
        }),
      ]),
    );
  });

  it("transfers every item in a batch to one shared department", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const electrician = await signedInAgent("diangong", "diangong123");
    const departments = (await warehouse.get("/api/departments").expect(200))
      .body as Array<{ id: number; name: string }>;
    const targetDepartment = departments.find(
      (department) => department.name === "电工组",
    );
    const first = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "批量调拨商品甲",
          sku: "BATCH-TRANSFER-A",
          quantity: 4,
          totalAmount: 40,
        }),
      )
      .expect(201);
    const second = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "批量调拨商品乙",
          sku: "BATCH-TRANSFER-B",
          quantity: 6,
          totalAmount: 60,
        }),
      )
      .expect(201);

    const response = await warehouse
      .post("/api/outbound/batch")
      .send({
        items: [
          { itemId: first.body.itemId, quantity: 2 },
          { itemId: second.body.itemId, quantity: 3 },
        ],
        mode: "transfer",
        toDepartmentId: targetDepartment?.id,
        outboundAt: "2026-08-01",
        notes: "批量调拨备注",
      })
      .expect(201);

    expect(response.body).toHaveLength(2);
    expect(
      response.body.every(
        (movement: { flowType: string; relatedDepartmentId: number }) =>
          movement.flowType === "transfer_out" &&
          movement.relatedDepartmentId === targetDepartment?.id,
      ),
    ).toBe(true);
    await expect(stockForItem(first.body.itemId)).resolves.toBe(2);
    await expect(stockForItem(second.body.itemId)).resolves.toBe(3);
    expect((await electrician.get("/api/inventory").expect(200)).body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "批量调拨商品甲", stock: 2 }),
        expect.objectContaining({ name: "批量调拨商品乙", stock: 3 }),
      ]),
    );
  });

  it("validates batch input and rolls back all items when one item fails", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const boss = await signedInAgent("boss", "boss123");
    const first = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "批量回滚商品甲",
          sku: "BATCH-ROLLBACK-A",
          quantity: 2,
          totalAmount: 20,
        }),
      )
      .expect(201);
    const second = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "批量回滚商品乙",
          sku: "BATCH-ROLLBACK-B",
          quantity: 1,
          totalAmount: 10,
        }),
      )
      .expect(201);

    await warehouse.post("/api/outbound/batch").send({ items: [] }).expect(400);
    await warehouse
      .post("/api/outbound/batch")
      .send({
        items: [
          { itemId: first.body.itemId, quantity: 1 },
          { itemId: first.body.itemId, quantity: 1 },
        ],
        mode: "consume",
        usagePersonName: "重复商品测试",
      })
      .expect(400);
    await warehouse
      .post("/api/outbound/batch")
      .send({
        items: [{ itemId: first.body.itemId, quantity: 1 }],
        mode: "consume",
      })
      .expect(400);
    await warehouse
      .post("/api/outbound/batch")
      .send({
        items: [{ itemId: first.body.itemId, quantity: 1 }],
        mode: "transfer",
      })
      .expect(400);
    await boss
      .post("/api/outbound/batch")
      .send({
        items: [{ itemId: first.body.itemId, quantity: 1 }],
        mode: "consume",
        usagePersonName: "老板无权出库",
      })
      .expect(403);

    await warehouse
      .post("/api/outbound/batch")
      .send({
        items: [
          { itemId: first.body.itemId, quantity: 1 },
          { itemId: second.body.itemId, quantity: 2 },
        ],
        mode: "consume",
        usagePersonName: "整批回滚测试",
      })
      .expect(409);

    await expect(stockForItem(first.body.itemId)).resolves.toBe(2);
    await expect(stockForItem(second.body.itemId)).resolves.toBe(1);
  });

  it("serializes overlapping batches without partially applying the failed batch", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const shared = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "并发批量共享商品",
          sku: "BATCH-CONCURRENT-SHARED",
          quantity: 1,
          totalAmount: 10,
        }),
      )
      .expect(201);
    const companions = await Promise.all(
      ["甲", "乙"].map((suffix) =>
        warehouse
          .post("/api/inbound/manual")
          .send(
            inboundPayload({
              itemName: `并发批量陪同商品${suffix}`,
              sku: `BATCH-CONCURRENT-${suffix}`,
              quantity: 1,
              totalAmount: 10,
            }),
          )
          .then((response) => {
            expect(response.status).toBe(201);
            return response;
          }),
      ),
    );
    const payloads = companions.map((companion, index) => ({
      items: [
        { itemId: shared.body.itemId, quantity: 1 },
        { itemId: companion.body.itemId, quantity: 1 },
      ],
      mode: "consume",
      usagePersonName: `并发批量使用人${index + 1}`,
    }));

    const responses = await Promise.all(
      payloads.map((payload) =>
        warehouse.post("/api/outbound/batch").send(payload),
      ),
    );
    expect(responses.map((response) => response.status).sort()).toEqual([
      201, 409,
    ]);
    const failedIndex = responses.findIndex(
      (response) => response.status === 409,
    );
    const successfulIndex = failedIndex === 0 ? 1 : 0;

    await expect(stockForItem(shared.body.itemId)).resolves.toBe(0);
    await expect(
      stockForItem(companions[failedIndex].body.itemId),
    ).resolves.toBe(1);
    await expect(
      stockForItem(companions[successfulIndex].body.itemId),
    ).resolves.toBe(0);
  });

  it("serializes concurrent outbound requests so stock never becomes negative", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const inbound = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "并发出库测试",
          sku: "CONCURRENT",
          quantity: 1,
          totalAmount: 10,
        }),
      )
      .expect(201);

    const payload = {
      itemId: inbound.body.itemId,
      quantity: 1,
      mode: "consume",
      usagePersonName: "并发测试",
    };
    const responses = await Promise.all([
      warehouse.post("/api/outbound").send(payload),
      warehouse.post("/api/outbound").send(payload),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([
      201, 409,
    ]);
    const stock = await appContext.db
      .prepare(
        "SELECT COALESCE(SUM(quantity_delta), 0) AS stock FROM stock_movements WHERE item_id = ?",
      )
      .get<{ stock: number | string }>(inbound.body.itemId);
    expect(Number(stock?.stock)).toBe(0);
  });

  it("serializes concurrent inbound requests with conflicting recycling requirements", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const itemName = "并发入库回收属性测试";
    const payload = inboundPayload({
      itemName,
      sku: "CONCURRENT-RECYCLE",
      quantity: 1,
      totalAmount: 10,
    });

    const responses = await Promise.all([
      warehouse
        .post("/api/inbound/manual")
        .send({ ...payload, requiresRecycling: true }),
      warehouse
        .post("/api/inbound/manual")
        .send({ ...payload, requiresRecycling: false }),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([
      201, 409,
    ]);
    const conflict = responses.find((response) => response.status === 409);
    expect([
      "该商品在商品维护中设置为需要回收，入库时必须勾选“需要回收”；如需修改，请前往商品维护。",
      "该商品在商品维护中设置为无需回收，入库时请取消勾选“需要回收”；如需修改，请前往商品维护。",
    ]).toContain(conflict?.body.error);

    const matchingItems = (
      (await warehouse.get("/api/items").expect(200)).body as Array<{
        name: string;
      }>
    ).filter((item) => item.name === itemName);
    expect(matchingItems).toHaveLength(1);
    expect(
      findStock(
        (await warehouse.get("/api/inventory").expect(200)).body,
        itemName,
      ),
    ).toBe(1);
  });

  it("filters movement exports by department and displayed business flow", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "业务筛选采购商品",
          supplierName: "线下供应商",
          quantity: 1,
          totalAmount: 10,
        }),
      )
      .expect(201);
    const consumedInbound = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "业务筛选出库商品",
          quantity: 1,
          totalAmount: 10,
        }),
      )
      .expect(201);
    await warehouse
      .post("/api/outbound")
      .send({
        itemId: consumedInbound.body.itemId,
        quantity: 1,
        mode: "consume",
        usagePersonName: "筛选测试",
        outboundAt: "2026-07-08",
        notes: "业务筛选出库标记",
      })
      .expect(201);

    const boss = await signedInAgent("boss", "boss123");
    const exportResponse = await boss
      .get("/api/export/movements.xlsx?department=库房&flow=采购入库")
      .buffer(true)
      .parse(binaryParser)
      .expect(200);
    expect(exportResponse.headers["content-disposition"]).toContain(
      encodeURIComponent("库房_采购入库_库存流水.xlsx"),
    );

    const workbookText = exportResponse.body.toString("utf8");
    expect(workbookText).toContain("业务筛选采购商品");
    expect(workbookText).not.toContain("业务筛选出库标记");
  });

  it("stores production history without creating warehouse finished inventory", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const electrician = await signedInAgent("diangong", "diangong123");
    const boss = await signedInAgent("boss", "boss123");
    const departments = (await warehouse.get("/api/departments").expect(200))
      .body as Array<{ id: number; name: string }>;
    const electricianDepartment = departments.find(
      (department) => department.name === "电工组",
    );
    const warehouseDepartment = departments.find(
      (department) => department.name === "库房",
    );

    const inbound = await warehouse
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "制作历史材料",
          sku: "PRODUCTION-HISTORY",
          quantity: 4,
          totalAmount: 80,
        }),
      )
      .expect(201);
    await warehouse
      .post("/api/outbound")
      .send({
        itemId: inbound.body.itemId,
        quantity: 4,
        mode: "transfer",
        toDepartmentId: electricianDepartment?.id,
      })
      .expect(201);
    const material = (
      await electrician.get("/api/inventory").expect(200)
    ).body.find((row: { name: string }) => row.name === "制作历史材料");

    await createAndConfirmProductOutbound(electrician, {
      productName: "控制柜记录",
      projectName: "甲项目",
      finishedQuantity: 2,
      outboundAt: "2026-07-08",
      notes: "制作备注",
      components: [{ itemId: material.id, quantity: 2 }],
    });
    const stored = await appContext.db
      .prepare(
        `SELECT finished_good_id, target_department_id
         FROM product_outbounds
         WHERE product_name = ?
         ORDER BY id DESC
         LIMIT 1`,
      )
      .get<{
        finished_good_id: number | null;
        target_department_id: number | null;
      }>("控制柜记录");
    expect(stored).toEqual({
      finished_good_id: null,
      target_department_id: null,
    });

    const staffRows = await electrician
      .get("/api/product-outbounds")
      .expect(200);
    expect(staffRows.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          productName: "控制柜记录",
          projectName: "甲项目",
          sourceDepartmentName: "电工组",
          notes: "制作备注",
        }),
      ]),
    );
    await electrician
      .get(`/api/product-outbounds?departmentId=${warehouseDepartment?.id}`)
      .expect(403);
    await warehouse.get("/api/product-outbounds").expect(403);
    const bossRows = await boss
      .get(
        `/api/product-outbounds?departmentId=${electricianDepartment?.id}&date=2026`,
      )
      .expect(200);
    expect(bossRows.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ productName: "控制柜记录", costAmount: 40 }),
      ]),
    );
    const productOutboundExport = await boss
      .get(
        `/api/export/product-outbounds.xlsx?departmentId=${electricianDepartment?.id}&date=2026`,
      )
      .expect(200);
    expect(productOutboundExport.headers["content-disposition"]).toContain(
      encodeURIComponent("电工组_2026年_成品制作记录.xlsx"),
    );

    expect(
      findStock(
        (await warehouse.get("/api/inventory").expect(200)).body,
        "制作历史材料",
      ),
    ).toBe(0);
    await electrician
      .post("/api/product-outbounds")
      .send({
        productName: "库存不足成品",
        projectName: "甲项目",
        finishedQuantity: 1,
        components: [{ itemId: material.id, quantity: 99 }],
      })
      .expect(409);
  });

  it("keeps legacy finished-good data but removes all finished inventory and shipment runtime APIs", async () => {
    const warehouse = await signedInAgent("warehouse", "warehouse123");
    const boss = await signedInAgent("boss", "boss123");
    const warehouseDepartment = await appContext.db
      .prepare("SELECT id FROM departments WHERE is_warehouse = 1 LIMIT 1")
      .get<{ id: number }>();
    const item = await appContext.db
      .prepare(
        "SELECT id FROM items WHERE department_id = ? ORDER BY id DESC LIMIT 1",
      )
      .get<{ id: number }>(warehouseDepartment?.id);
    expect(warehouseDepartment).toBeDefined();
    expect(item).toBeDefined();

    const finishedGood = await appContext.db
      .prepare(
        `INSERT INTO finished_goods (
          product_name, project_name, usage_inventory_key, usage_inventory_summary, unit, notes
        ) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "停用成品流水",
        "历史项目",
        "legacy-test-key",
        "历史用料",
        "件",
        "历史保留",
      );
    await appContext.db
      .prepare(
        `INSERT INTO finished_good_movements (
          department_id, finished_good_id, movement_type, flow_type,
          quantity_delta, amount, reason, notes, operator_name
        ) VALUES (?, ?, 'inbound', 'product_inbound', 1, 10, ?, ?, ?)`,
      )
      .run(
        warehouseDepartment?.id,
        finishedGood.insertId,
        "历史成品入库",
        "仅兼容保留",
        "历史操作人",
      );
    await appContext.db
      .prepare(
        `INSERT INTO stock_movements (
          department_id, item_id, movement_type, flow_type, source_type,
          quantity_delta, amount, reason, notes, operator_name, raw_text
        ) VALUES (?, ?, 'outbound', 'shipment_outbound', 'other', 0, 0, ?, ?, ?, '')`,
      )
      .run(
        warehouseDepartment?.id,
        item?.id,
        "历史普通发货",
        "普通库存历史发货流水",
        "历史操作人",
      );

    const legacyFinishedCount = await tableRowCount("finished_good_movements");
    const legacyShipmentCount = await tableRowCount("shipments");
    for (const agent of [warehouse, boss]) {
      await agent.get("/api/finished-goods/inventory").expect(404);
      await agent.get("/api/shipments").expect(404);
      await agent.post("/api/shipments").send({ lines: [] }).expect(404);
      await agent.get("/api/product-outbound-options").expect(404);
      await agent.get("/api/export/shipments.xlsx").expect(404);
    }

    const movements = (await boss.get("/api/movements").expect(200))
      .body as Array<Record<string, unknown>>;
    expect(movements).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          flowType: "shipment_outbound",
          notes: "普通库存历史发货流水",
        }),
      ]),
    );
    expect(
      movements.some((movement) => movement.itemName === "停用成品流水"),
    ).toBe(false);
    expect(
      movements.every(
        (movement) =>
          !("finishedGoodId" in movement) &&
          !("ledgerType" in movement) &&
          !("companyAmountDelta" in movement),
      ),
    ).toBe(true);
    await expect(tableRowCount("finished_good_movements")).resolves.toBe(
      legacyFinishedCount,
    );
    await expect(tableRowCount("shipments")).resolves.toBe(legacyShipmentCount);
  });

  it("lets boss manage employee accounts while protecting seeded accounts and sessions", async () => {
    const boss = await signedInAgent("boss", "boss123");
    const warehouseSeed = await signedInAgent("warehouse", "warehouse123");
    await warehouseSeed.get("/api/users").expect(403);

    const departments = (await boss.get("/api/departments").expect(200))
      .body as Array<{ id: number; name: string }>;
    const warehouseDepartment = departments.find(
      (department) => department.name === "库房",
    );
    const electricianDepartment = departments.find(
      (department) => department.name === "电工组",
    );
    expect(warehouseDepartment).toBeDefined();
    expect(electricianDepartment).toBeDefined();

    const seededUsers = (await boss.get("/api/users").expect(200))
      .body as Array<{
      id: number;
      username: string;
      active: boolean;
      isSystem: boolean;
    }>;
    const seededWarehouse = seededUsers.find(
      (user) => user.username === "warehouse",
    );
    expect(seededWarehouse).toMatchObject({ active: true, isSystem: true });
    await boss
      .patch(`/api/users/${seededWarehouse?.id}`)
      .send({ active: false })
      .expect(403);
    await boss.delete(`/api/users/${seededWarehouse?.id}`).expect(403);

    const employee = await boss
      .post("/api/users")
      .send({
        username: "dg.worker",
        displayName: "电工员工",
        departmentId: electricianDepartment?.id,
        password: "worker123",
      })
      .expect(201);
    expect(employee.body).toMatchObject({
      username: "dg.worker",
      displayName: "电工员工",
      role: "staff",
      departmentName: "电工组",
      active: true,
      isSystem: false,
    });

    const electrician = await signedInAgent("dg.worker", "worker123");
    const session = await electrician.get("/api/auth/session").expect(200);
    expect(session.body.user).toMatchObject({
      username: "dg.worker",
      departmentName: "电工组",
    });
    await electrician
      .get(`/api/inventory?departmentId=${warehouseDepartment?.id}`)
      .expect(403);
    await electrician.get("/api/users").expect(403);
    await electrician.delete(`/api/users/${employee.body.id}`).expect(403);
    await electrician.post("/api/shipments").send({ lines: [] }).expect(404);

    const warehouseEmployee = await boss
      .post("/api/users")
      .send({
        username: "wh.worker",
        displayName: "库房员工",
        departmentId: warehouseDepartment?.id,
        password: "worker123",
      })
      .expect(201);
    expect(warehouseEmployee.body).toMatchObject({
      username: "wh.worker",
      departmentName: "库房",
    });

    const warehouseWorker = await signedInAgent("wh.worker", "worker123");
    await warehouseWorker
      .post("/api/inbound/manual")
      .send(
        inboundPayload({
          itemName: "库房员工入库",
          quantity: 1,
          totalAmount: 12,
        }),
      )
      .expect(201);
    await warehouseWorker
      .post("/api/shipments")
      .send({ lines: [] })
      .expect(404);
    const employeeImportBatch = await appContext.db
      .prepare(
        `
        INSERT INTO purchase_import_batches (
          fingerprint, original_filename, sheet_name, row_count,
          total_quantity, total_amount, operator_user_id, operator_name
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `,
      )
      .run(
        "e".repeat(64),
        "员工批次.xlsx",
        "员工表",
        1,
        1,
        12,
        warehouseEmployee.body.id,
        "库房员工",
      );

    await boss
      .patch(`/api/users/${employee.body.id}`)
      .send({ displayName: "电工员工二", active: false })
      .expect(200);
    await request(appContext.app)
      .post("/api/auth/login")
      .send({ username: "dg.worker", password: "worker123" })
      .expect(401);
    await electrician.get("/api/inventory").expect(401);

    await boss
      .patch(`/api/users/${employee.body.id}`)
      .send({ departmentId: electricianDepartment?.id, active: true })
      .expect(200);
    const activeElectrician = await signedInAgent("dg.worker", "worker123");
    await boss
      .post(`/api/users/${employee.body.id}/password`)
      .send({ password: "worker456" })
      .expect(200);
    await activeElectrician.get("/api/inventory").expect(401);
    await request(appContext.app)
      .post("/api/auth/login")
      .send({ username: "dg.worker", password: "worker123" })
      .expect(401);
    await request(appContext.app)
      .post("/api/auth/login")
      .send({ username: "dg.worker", password: "worker456" })
      .expect(200);

    await boss.delete(`/api/users/${warehouseEmployee.body.id}`).expect(200);
    await warehouseWorker.get("/api/inventory").expect(401);
    await request(appContext.app)
      .post("/api/auth/login")
      .send({ username: "wh.worker", password: "worker123" })
      .expect(401);
    const movements = await boss.get("/api/movements").expect(200);
    expect(movements.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          itemName: "库房员工入库",
          operatorName: "库房员工",
        }),
      ]),
    );
    const retainedImportBatch = await appContext.db
      .prepare(
        "SELECT operator_user_id, operator_name FROM purchase_import_batches WHERE id = ?",
      )
      .get<{ operator_user_id: number | null; operator_name: string }>(
        employeeImportBatch.insertId,
      );
    expect(retainedImportBatch).toEqual({
      operator_user_id: null,
      operator_name: "库房员工",
    });
    expect((await boss.get("/api/users").expect(200)).body).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ username: "wh.worker" }),
      ]),
    );
  });
});

function inboundPayload(overrides: Record<string, unknown> = {}) {
  return {
    category: "电器类",
    itemName: "测试商品",
    sku: "",
    unit: "件",
    quantity: 1,
    supplierName: "默认测试供应商",
    totalAmount: 10,
    purchasedAt: "2026-07-08",
    requiresRecycling: false,
    ...overrides,
  };
}

function rawMaterialReceiptPayload(overrides: Record<string, unknown> = {}) {
  const {
    name = "Q235钢板",
    specification = "10mm",
    unit = "张",
    quantity = 4,
    documentWeight = 2.5,
    unitPrice = 4000,
    weighbridgeWeight = 2.48,
    supplierName = "供应商甲",
    notes,
    groups,
    ...receiptOverrides
  } = overrides;
  return {
    receiptDate: "2026-07-17",
    vehicleNumber: String(notes ?? "渝A12345"),
    groups: groups ?? [
      {
        name,
        supplierName,
        documentWeight,
        unitPrice,
        weighbridgeWeight,
        lines: [{ specification, unit, quantity }],
      },
    ],
    ...receiptOverrides,
  };
}

async function signedInAgent(username: string, password: string) {
  const agent = request.agent(appContext.app);
  await agent.post("/api/auth/login").send({ username, password }).expect(200);
  return agent;
}

async function createAndConfirmProductOutbound(
  agent: Awaited<ReturnType<typeof signedInAgent>>,
  payload: Record<string, unknown>,
) {
  const draft = await agent
    .post("/api/product-outbounds")
    .send(payload)
    .expect(201);
  return agent
    .post(`/api/product-outbound-drafts/${draft.body.id}/confirm`)
    .expect(200);
}

async function purchaseWorkbookBuffer() {
  const workbook = new ExcelJS.Workbook();
  const valid = workbook.addWorksheet("正确表");
  valid.addRow([...purchaseImportHeaders]);
  valid.addRows(purchaseWorkbookDataRows());

  const invalid = workbook.addWorksheet("错误表");
  invalid.addRow([...purchaseImportHeaders]);
  invalid.addRow([
    "2026-07-01",
    "Excel测试类",
    "Excel错误商品",
    "BAD",
    "件",
    2,
    10,
    25,
    "",
    "Excel测试供应商",
    0,
  ]);

  workbook.addWorksheet("空表");
  const hiddenDuplicate = workbook.addWorksheet("隐藏重复表");
  hiddenDuplicate.state = "hidden";
  hiddenDuplicate.addRow([...purchaseImportHeaders]);
  hiddenDuplicate.addRows(
    valid
      .getRows(2, 2)!
      .map((row) => (Array.isArray(row.values) ? row.values.slice(1) : [])),
  );

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function purchaseWorkbookDataRows(): Array<Array<string | number>> {
  return [
    [
      "2026-07-01",
      "Excel测试类",
      "Excel导入螺栓",
      "M8",
      "个",
      2,
      10,
      20,
      "第一行",
      "Excel测试供应商",
      0,
    ],
    [
      "2026/7/02",
      "Excel测试类",
      "Excel导入螺栓",
      "M8",
      "个",
      3,
      10,
      30,
      "第二行",
      "Excel测试供应商",
      "0",
    ],
  ];
}

function legacyPurchaseWorkbookBuffer(
  sheetName: string,
  rows: Array<Array<string | number>>,
) {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([[...purchaseImportHeaders], ...rows]),
    sheetName,
  );
  return Buffer.from(
    XLSX.write(workbook, { type: "buffer", bookType: "biff8" }),
  );
}

function binaryParser(
  res: SuperAgentResponse,
  callback: (error: Error | null, body: Buffer) => void,
) {
  const chunks: Buffer[] = [];
  res.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
  res.on("end", () => callback(null, Buffer.concat(chunks)));
  res.on("error", (error) => callback(error, Buffer.alloc(0)));
}

async function columnNames(table: string): Promise<string[]> {
  const rows = await appContext.db.query<{ Field: string }>(
    `SHOW COLUMNS FROM ${quoteIdentifier(table)}`,
  );
  return rows.map((row) => row.Field);
}

async function columnType(table: string, column: string): Promise<string> {
  const row = await appContext.db
    .prepare(
      `
      SELECT COLUMN_TYPE AS columnType
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?
    `,
    )
    .get<{ columnType: string }>(table, column);
  return row?.columnType ?? "";
}

async function columnIsNullable(table: string, column: string) {
  const row = await appContext.db
    .prepare(
      `
      SELECT IS_NULLABLE AS isNullable
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?
    `,
    )
    .get<{ isNullable: "YES" | "NO" }>(table, column);
  return row?.isNullable === "YES";
}

async function tableRowCount(table: string) {
  const row = await appContext.db
    .prepare(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(table)}`)
    .get<{ count: number | string }>();
  return Number(row?.count ?? 0);
}

async function foreignKeyDeleteRule(table: string, constraint: string) {
  const row = await appContext.db
    .prepare(
      `
      SELECT DELETE_RULE AS deleteRule
      FROM information_schema.REFERENTIAL_CONSTRAINTS
      WHERE CONSTRAINT_SCHEMA = DATABASE()
        AND TABLE_NAME = ?
        AND CONSTRAINT_NAME = ?
    `,
    )
    .get<{ deleteRule: string }>(table, constraint);
  return row?.deleteRule ?? null;
}

async function tableExists(table: string): Promise<boolean> {
  const rows = await appContext.db.query<{ TABLE_NAME: string }>(
    `
    SELECT TABLE_NAME
    FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = ?
  `,
    [table],
  );
  return rows.length > 0;
}

function findStock(rows: Array<{ name: string; stock: number }>, name: string) {
  return rows
    .filter((row) => row.name === name)
    .reduce((sum, row) => sum + row.stock, 0);
}

async function stockForItem(itemId: number) {
  const row = await appContext.db
    .prepare(
      "SELECT COALESCE(SUM(quantity_delta), 0) AS stock FROM stock_movements WHERE item_id = ?",
    )
    .get<{ stock: number | string }>(itemId);
  return Number(row?.stock ?? 0);
}

function testDatabaseConfig(): DatabaseConfig {
  const suffix = `${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const overrides: Partial<DatabaseConfig> = {
    database: `warehouse_demo_test_${suffix}`,
    password:
      process.env.MYSQL_TEST_PASSWORD ??
      process.env.MYSQL_PASSWORD ??
      "123456",
  };

  if (process.env.MYSQL_TEST_HOST ?? process.env.MYSQL_HOST) {
    overrides.host = process.env.MYSQL_TEST_HOST ?? process.env.MYSQL_HOST;
  }
  if (process.env.MYSQL_TEST_PORT ?? process.env.MYSQL_PORT) {
    overrides.port = Number(
      process.env.MYSQL_TEST_PORT ?? process.env.MYSQL_PORT,
    );
  }
  if (process.env.MYSQL_TEST_USER ?? process.env.MYSQL_USER) {
    overrides.user = process.env.MYSQL_TEST_USER ?? process.env.MYSQL_USER;
  }
  if (
    process.env.MYSQL_TEST_CONNECTION_LIMIT ??
    process.env.MYSQL_CONNECTION_LIMIT
  ) {
    overrides.connectionLimit = Number(
      process.env.MYSQL_TEST_CONNECTION_LIMIT ??
        process.env.MYSQL_CONNECTION_LIMIT,
    );
  }

  return getDatabaseConfig(overrides);
}

async function dropTestDatabase(config: DatabaseConfig) {
  if (!config.database.startsWith("warehouse_demo_test_")) {
    throw new Error(`Refusing to drop non-test database: ${config.database}`);
  }

  const connection = await createConnection({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    dateStrings: true,
    decimalNumbers: true,
    timezone: "Z",
  });
  try {
    await connection.query(
      `DROP DATABASE IF EXISTS ${quoteIdentifier(config.database)}`,
    );
  } finally {
    await connection.end();
  }
}
