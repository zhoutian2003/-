import { describe, expect, it } from "vitest";
import {
  inventoryColumns,
  movementColumns,
  movementExportRows,
  productOutboundColumns,
} from "./xlsx";

describe("xlsx export helpers", () => {
  it("omits the department column from inventory exports", () => {
    expect(inventoryColumns.map((column) => column.header)).toEqual([
      "品种类别",
      "商品",
      "规格",
      "库存均价",
      "库存",
      "最低库存",
      "单位",
      "回收",
      "状态",
    ]);
  });

  it("labels adjustment movements as adjustment in exports", () => {
    const [row] = movementExportRows([
      {
        createdAt: "2026-07-08T10:00:00",
        departmentName: "库房",
        relatedDepartmentName: "",
        category: "工具类",
        itemName: "扳手",
        sku: "",
        movementType: "adjustment",
        flowType: "stock_adjustment",
        quantityDelta: -1,
        sourceType: "other",
        supplierName: "",
        unitPrice: null,
        amount: null,
        operatorName: "老板",
        reason: "盘点",
        notes: "",
      },
    ]);

    expect(row.movementType).toBe("调整");
  });

  it("labels manual inbound movements as purchase inbound in exports", () => {
    const [row] = movementExportRows([
      {
        createdAt: "2026-07-08T10:00:00",
        departmentName: "库房",
        relatedDepartmentName: "",
        category: "工具类",
        itemName: "扳手",
        sku: "",
        movementType: "inbound",
        flowType: "manual_inbound",
        quantityDelta: 5,
        sourceType: "purchase",
        supplierName: "供应商A",
        unitPrice: null,
        amount: 100,
        operatorName: "库房",
        reason: "采购入库",
        notes: "",
      },
    ]);

    expect(row.flowType).toBe("采购入库");
    expect(row.reason).toBe("");
    expect(row.quantityDelta).toEqual({ kind: "precise-number", value: "5" });
    expect(row.unitPrice).toBeNull();
    expect(row.amount).toEqual({ kind: "precise-number", value: "100" });
  });

  it("uses original purchase decimals in movement exports", () => {
    const [row] = movementExportRows([
      movementExportInput({
        quantityDelta: 1.23,
        unitPrice: 2.35,
        amount: 2.89,
        sourceQuantity: "1.23456789",
        sourceUnitPrice: "2.34567891",
        sourceAmount: "2.8958998625361999",
      }),
    ]);

    expect(row.quantityDelta).toEqual({
      kind: "precise-number",
      value: "1.23456789",
    });
    expect(row.unitPrice).toEqual({
      kind: "precise-number",
      value: "2.34567891",
    });
    expect(row.amount).toEqual({
      kind: "precise-number",
      value: "2.8958998625361999",
    });
  });

  it("omits movement source from movement exports", () => {
    expect(movementColumns.map((column) => column.header)).toEqual([
      "时间",
      "归属部门",
      "关联部门",
      "品种类别",
      "商品",
      "规格",
      "类型",
      "业务",
      "数量",
      "单价",
      "成本流转",
      "业务事务号",
      "操作人",
      "备注列/使用人",
    ]);
    expect(movementExportRows([movementExportInput()])[0]).not.toHaveProperty(
      "source",
    );
  });

  it("omits the warehouse inbound department column from product outbound exports", () => {
    expect(productOutboundColumns.map((column) => column.header)).toEqual([
      "制作日期",
      "产品名称",
      "使用项目",
      "制作部门",
      "成品数量",
      "使用库存",
      "数量",
      "成本",
      "备注",
    ]);
  });
});

function movementExportInput(overrides: Record<string, unknown> = {}) {
  return {
    createdAt: "2026-07-08T10:00:00",
    departmentName: "库房",
    relatedDepartmentName: "",
    category: "工具类",
    itemName: "扳手",
    sku: "",
    movementType: "inbound",
    flowType: "manual_inbound",
    quantityDelta: 1,
    sourceType: "purchase",
    supplierName: "",
    unitPrice: null,
    amount: null,
    operatorName: "库房",
    reason: "",
    notes: "",
    ...overrides,
  };
}
