import { describe, expect, it } from "vitest";
import {
  batchOutboundInputSchema,
  manualInboundInputSchema,
  outboundInputSchema,
  productOutboundInputSchema,
  rawMaterialReceiptInputSchema,
  recoverRecyclingRecordInputSchema,
} from "./schemas";

describe("decimal outbound quantity schemas", () => {
  it.each([0.001, 1.25, 1.234])(
    "accepts a positive quantity with at most three decimals: %s",
    (quantity) => {
      expect(
        outboundInputSchema.safeParse({ itemId: 1, quantity }).success,
      ).toBe(true);
      expect(
        recoverRecyclingRecordInputSchema.safeParse({ quantity }).success,
      ).toBe(true);
    },
  );

  it.each([0, -0.001, 1.2345])(
    "rejects an invalid quantity: %s",
    (quantity) => {
      expect(
        outboundInputSchema.safeParse({ itemId: 1, quantity }).success,
      ).toBe(false);
    },
  );

  it("accepts decimal batch and production components while keeping finished quantities integral", () => {
    expect(
      batchOutboundInputSchema.safeParse({
        items: [{ itemId: 1, quantity: 0.125 }],
      }).success,
    ).toBe(true);
    expect(
      productOutboundInputSchema.safeParse({
        productName: "成品",
        projectName: "项目",
        finishedQuantity: 2,
        components: [{ itemId: 1, quantity: 0.375 }],
      }).success,
    ).toBe(true);
    expect(
      productOutboundInputSchema.safeParse({
        productName: "成品",
        projectName: "项目",
        finishedQuantity: 1.5,
        components: [{ itemId: 1, quantity: 0.375 }],
      }).success,
    ).toBe(false);
  });

  it("accepts raw-material weights with up to six decimals and rejects more", () => {
    const input = {
      receiptDate: "2026-08-06",
      vehicleNumber: "渝A12345",
      groups: [
        {
          name: "钢板",
          supplierName: "供应商甲",
          documentWeight: "1.230000",
          unitPrice: 4000,
          weighbridgeWeight: "1.230456",
          lines: [{ specification: "10mm", unit: "张", quantity: 1 }],
        },
      ],
    };
    expect(rawMaterialReceiptInputSchema.safeParse(input).success).toBe(true);
    expect(
      rawMaterialReceiptInputSchema.safeParse({
        ...input,
        groups: [{ ...input.groups[0], weighbridgeWeight: "1.2304567" }],
      }).success,
    ).toBe(false);
  });
});

describe("manual inbound schema", () => {
  const validInput = {
    itemName: "测试商品",
    category: "电器类",
    unit: "件",
    quantity: 1,
    supplierName: "测试供应商",
    totalAmount: 10,
  };

  it("requires an explicit recycling attribute", () => {
    expect(manualInboundInputSchema.safeParse(validInput).success).toBe(false);
    expect(
      manualInboundInputSchema.safeParse({
        ...validInput,
        requiresRecycling: false,
      }).success,
    ).toBe(true);
    expect(
      manualInboundInputSchema.safeParse({
        ...validInput,
        requiresRecycling: true,
      }).success,
    ).toBe(true);
  });
});
