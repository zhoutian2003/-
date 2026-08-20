import { describe, expect, it } from "vitest";
import type { AppDatabase, Statement } from "../db";
import {
  listDepartmentRecentInbounds,
  listProductOutbounds,
  listSupplierPurchases,
} from "./warehouseRepository";

interface RecordedQuery {
  sql: string;
  params: unknown[];
}

describe("warehouse repository batch reads", () => {
  it("reads all recent purchase inbounds for one warehouse department and groups Excel rows", async () => {
    const { db, queries } = scriptedDatabase((sql) => {
      if (sql.includes("COALESCE(pib.created_at, transactions.created_at)"))
        return [
          recentInboundRow({
            id: 10,
            itemId: 110,
            rawText: JSON.stringify({ version: 1, unitPrice: 12.34 }),
            quantity: 2,
            amount: 24.68,
            itemName: "手工商品",
          }),
          recentInboundRow({
            id: 12,
            itemId: 112,
            batchId: 7,
            sourceRowNumber: 3,
            sourceQuantity: "2.000",
            sourceUnitPrice: "5.125",
            sourceAmount: "10.250",
            originalFilename: "采购.xlsx",
            sheetName: "明细",
            batchRowCount: 2,
            batchTotalQuantity: 3,
            batchTotalAmount: 15.375,
            itemName: "批量商品乙",
          }),
          recentInboundRow({
            id: 11,
            itemId: 111,
            batchId: 7,
            sourceRowNumber: 2,
            sourceQuantity: "1.000",
            sourceUnitPrice: "5.125",
            sourceAmount: "5.125",
            originalFilename: "采购.xlsx",
            sheetName: "明细",
            batchRowCount: 2,
            batchTotalQuantity: 3,
            batchTotalAmount: 15.375,
            itemName: "批量商品甲",
          }),
        ];
      if (sql.includes("quantity_delta AS quantityDelta"))
        return [
          {
            id: 10,
            itemId: 110,
            quantityDelta: 2,
            createdAt: "2026-08-01 16:00:00",
          },
          {
            id: 11,
            itemId: 111,
            quantityDelta: 1,
            createdAt: "2026-08-01 16:00:00",
          },
          {
            id: 12,
            itemId: 112,
            quantityDelta: 2,
            createdAt: "2026-08-01 16:00:00",
          },
        ];
      if (sql.includes("FROM inventory_reservations")) return [];
      throw new Error(`Unexpected query: ${sql}`);
    });

    const groups = await listDepartmentRecentInbounds(db, 3);

    expect(queries).toHaveLength(3);
    expect(queries[0]?.params).toEqual([3]);
    expect(queries[0]?.sql).toContain("sm.department_id = ?");
    expect(queries[0]?.sql).toContain("INTERVAL 168 HOUR");
    expect(queries[0]?.sql).not.toContain("operator_user_id = ?");
    expect(queries[0]?.sql).not.toContain("LIMIT");
    expect(groups).toMatchObject([
      {
        id: "manual:10",
        kind: "manual",
        records: [
          {
            itemName: "手工商品",
            unitPrice: 12.34,
            canEdit: true,
            usageStatus: "unused",
          },
        ],
      },
      {
        id: "excel:7",
        kind: "excel",
        originalFilename: "采购.xlsx",
        sheetName: "明细",
        rowCount: 2,
        records: [
          { itemName: "批量商品甲", sourceRowNumber: 2 },
          { itemName: "批量商品乙", sourceRowNumber: 3 },
        ],
      },
    ]);
  });

  it("reads only warehouse manual purchase movements for supplier reports", async () => {
    const { db, queries } = scriptedDatabase((sql) => {
      if (sql.includes("FROM stock_movements sm")) {
        return [
          {
            id: 10,
            supplierName: "供应商甲",
            purchasedAt: "2026-07-10 00:00:00",
            itemName: "扳手",
            sku: "B-1",
            unit: "把",
            quantity: 4,
            amount: 30,
            notes: "测试",
          },
        ];
      }
      throw new Error(`Unexpected query: ${sql}`);
    });

    const rows = await listSupplierPurchases(db);

    expect(queries).toHaveLength(1);
    expect(queries[0]?.sql).toContain("d.is_warehouse = 1");
    expect(queries[0]?.sql).toContain("sm.flow_type = 'manual_inbound'");
    expect(queries[0]?.sql).toContain("sm.source_type = 'purchase'");
    expect(rows).toEqual([
      expect.objectContaining({
        id: 10,
        supplierName: "供应商甲",
        itemName: "扳手",
        quantity: 4,
        unitPrice: 7.5,
        amount: 30,
      }),
    ]);
  });

  it("loads product outbounds, components, and costs in three queries", async () => {
    const { db, queries } = scriptedDatabase((sql) => {
      if (sql.includes("FROM product_outbounds po")) {
        return [
          productOutboundRow(1, "控制柜"),
          productOutboundRow(2, "操作台"),
        ];
      }
      if (
        sql.includes("JOIN stock_movements sm") &&
        !sql.includes("JOIN items i")
      ) {
        return [
          { productOutboundId: 1, amount: 40 },
          { productOutboundId: 2, amount: 15 },
        ];
      }
      if (sql.includes("FROM product_outbound_components poc")) {
        return [
          productOutboundComponentRow(101, 1, "断路器", -40),
          productOutboundComponentRow(102, 2, "按钮", -15),
        ];
      }
      throw new Error(`Unexpected query: ${sql}`);
    });

    const rows = await listProductOutbounds(db, {}, true);

    expect(queries).toHaveLength(3);
    expect(queries[1]).toMatchObject({ params: [1, 2] });
    expect(queries[1]?.sql).toContain("IN (?, ?)");
    expect(queries[2]).toMatchObject({ params: [1, 2] });
    expect(rows).toMatchObject([
      {
        id: 1,
        productName: "控制柜",
        costAmount: 40,
        components: [{ itemName: "断路器", costAmount: 40 }],
      },
      {
        id: 2,
        productName: "操作台",
        costAmount: 15,
        components: [{ itemName: "按钮", costAmount: 15 }],
      },
    ]);
  });
});

function scriptedDatabase(
  resolve: (sql: string, params: unknown[]) => unknown[],
) {
  const queries: RecordedQuery[] = [];
  const db: AppDatabase = {
    prepare(sql: string): Statement {
      return {
        all: async <T = Record<string, unknown>>(...params: unknown[]) => {
          queries.push({ sql, params });
          return resolve(sql, params) as T[];
        },
        get: async () => {
          throw new Error(`Unexpected get query: ${sql}`);
        },
        run: async () => {
          throw new Error(`Unexpected run query: ${sql}`);
        },
      };
    },
    exec: async () => {
      throw new Error("Unexpected exec query");
    },
    query: async () => {
      throw new Error("Unexpected direct query");
    },
    transaction: async <T>(fn: (transaction: AppDatabase) => Promise<T>) =>
      fn(db),
    close: async () => undefined,
  };
  return { db, queries };
}

function productOutboundRow(id: number, productName: string) {
  return {
    id,
    product_name: productName,
    project_name: "测试项目",
    source_department_id: 2,
    sourceDepartmentName: "生产部",
    finished_quantity: 1,
    notes: "",
    outbound_at: "2026-07-10 00:00:00",
    created_at: "2026-07-10 00:00:00",
  };
}

function recentInboundRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    registeredAt: "2026-08-04 02:30:00",
    operatorName: "库房人员",
    purchasedAt: "2026-08-01 16:00:00",
    category: "电器类",
    itemName: "测试商品",
    sku: "SKU-1",
    unit: "件",
    requiresRecycling: 0,
    quantity: 1,
    amount: 10,
    rawText: "",
    sourceQuantity: null,
    sourceUnitPrice: null,
    sourceAmount: null,
    supplierName: "测试供应商",
    notes: "",
    batchId: null,
    sourceRowNumber: null,
    originalFilename: null,
    sheetName: null,
    batchRowCount: null,
    batchTotalQuantity: null,
    batchTotalAmount: null,
    ...overrides,
  };
}

function productOutboundComponentRow(
  id: number,
  productOutboundId: number,
  itemName: string,
  amount: number,
) {
  return {
    id,
    product_outbound_id: productOutboundId,
    item_id: id,
    movement_id: id + 1000,
    quantity: 1,
    amount,
    itemName,
    sku: `SKU-${id}`,
    category: "电气",
    unit: "件",
  };
}
