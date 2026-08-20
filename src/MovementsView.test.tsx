// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { Movement } from "../shared/contracts";
import { MovementsView } from "./App";

afterEach(cleanup);

describe("MovementsView quantity display", () => {
  it("shows signed integer, decimal and source-precision quantities compactly", () => {
    render(
      <MovementsView
        movements={[
          movement({ id: 1, rowKey: "stock:1", quantityDelta: 5 }),
          movement({ id: 2, rowKey: "stock:2", quantityDelta: -1.25 }),
          movement({
            id: 3,
            rowKey: "stock:3",
            quantityDelta: 1.2345678901234567,
            sourceQuantity: "1.234567890123456789",
          }),
        ]}
      />,
    );

    expect(screen.getByText("+5")).toBeInTheDocument();
    expect(screen.getByText("-1.25")).toBeInTheDocument();
    expect(screen.getByText("+1.234567890123456789")).toBeInTheDocument();
    expect(screen.queryByText("+5.00")).not.toBeInTheDocument();
    expect(screen.getAllByText("￥12.50")).toHaveLength(3);
  });
});

function movement(overrides: Partial<Movement>): Movement {
  return {
    id: 1,
    rowKey: "stock:1",
    itemId: 11,
    itemName: "测试商品",
    sku: "M-01",
    category: "测试类",
    unit: "件",
    departmentId: 1,
    departmentName: "库房",
    relatedDepartmentId: null,
    relatedDepartmentName: null,
    movementType: "inbound",
    flowType: "manual_inbound",
    sourceType: "purchase",
    quantityDelta: 5,
    externalOrderNo: null,
    supplierName: "测试供应商",
    unitPrice: 2.5,
    amount: 12.5,
    sourceQuantity: null,
    sourceUnitPrice: null,
    sourceAmount: null,
    transactionId: 1,
    businessType: "purchase",
    valueScope: "external_in",
    transactionAmountDelta: 12.5,
    costStatus: "valued",
    reason: "采购入库",
    notes: "",
    operatorName: "库房员",
    createdAt: "2026-08-04 10:00:00",
    ...overrides,
  };
}
