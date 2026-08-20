import { describe, expect, it } from "vitest";
import { buildOutboundConfirmation } from "./outboundConfirmation";

describe("buildOutboundConfirmation", () => {
  it("shows requested quantity, current stock, and remaining stock", () => {
    expect(
      buildOutboundConfirmation({
        itemName: "断路器",
        unit: "件",
        quantity: 2,
        currentStock: 5,
        targetLabel: "调拨给电工组",
      }),
    ).toBe(
      "确认登记出库：断路器，本次出库 2 / 件；当前库存 5 / 件，出库后剩余 3 / 件；调拨给电工组",
    );
  });

  it("formats decimal remaining stock without floating-point residue", () => {
    expect(
      buildOutboundConfirmation({
        itemName: "润滑油",
        unit: "桶",
        quantity: 0.1,
        currentStock: 0.3,
        targetLabel: "直接使用，使用人：张三",
      }),
    ).toContain("出库后剩余 0.2 / 桶");
  });
});
