import { describe, expect, it } from "vitest";
import { calculateRawMaterialReceiptAmounts } from "./rawMaterialRepository";

describe("raw material receipt calculations", () => {
  it("calculates amount and a negative weighbridge difference", () => {
    expect(calculateRawMaterialReceiptAmounts(2.5, 4000, 2.48)).toEqual({
      documentWeight: 2.5,
      documentWeightScale: 3,
      unitPrice: 4000,
      amount: 10000,
      weighbridgeWeight: 2.48,
      weighbridgeWeightScale: 3,
      weightDifference: -0.02,
      weightDifferenceScale: 3,
    });
  });

  it("keeps six-decimal weights while rounding money to two decimals", () => {
    expect(
      calculateRawMaterialReceiptAmounts(1.230456, 3456.789, 1.239789, 6, 6),
    ).toEqual({
      documentWeight: 1.230456,
      documentWeightScale: 6,
      unitPrice: 3456.79,
      amount: 4253.43,
      weighbridgeWeight: 1.239789,
      weighbridgeWeightScale: 6,
      weightDifference: 0.009333,
      weightDifferenceScale: 6,
    });
  });

  it("keeps a legacy unknown price distinct from an explicit zero price", () => {
    expect(calculateRawMaterialReceiptAmounts(1.25, null, 1.2)).toEqual({
      documentWeight: 1.25,
      documentWeightScale: 3,
      unitPrice: null,
      amount: null,
      weighbridgeWeight: 1.2,
      weighbridgeWeightScale: 3,
      weightDifference: -0.05,
      weightDifferenceScale: 3,
    });
    expect(calculateRawMaterialReceiptAmounts(1.25, 0, 1.2)).toEqual({
      documentWeight: 1.25,
      documentWeightScale: 3,
      unitPrice: 0,
      amount: 0,
      weighbridgeWeight: 1.2,
      weighbridgeWeightScale: 3,
      weightDifference: -0.05,
      weightDifferenceScale: 3,
    });
  });
});
