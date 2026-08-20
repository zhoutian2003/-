import { describe, expect, it } from "vitest";
import { formatQuantity, formatSignedQuantity } from "./quantity";

describe("quantity display formatting", () => {
  it("hides insignificant decimals and keeps meaningful source precision", () => {
    expect(formatQuantity("3")).toBe("3");
    expect(formatQuantity("3.0")).toBe("3");
    expect(formatQuantity("3.000")).toBe("3");
    expect(formatQuantity("3.500")).toBe("3.5");
    expect(formatQuantity("1.234567890123456789")).toBe("1.234567890123456789");
  });

  it("keeps numeric quantities within the existing three-decimal precision", () => {
    expect(formatQuantity(3)).toBe("3");
    expect(formatQuantity(3.5)).toBe("3.5");
    expect(formatQuantity(1.23456)).toBe("1.235");
  });

  it("adds the movement sign without losing source precision", () => {
    expect(formatSignedQuantity(5, "5.000")).toBe("+5");
    expect(formatSignedQuantity(-2)).toBe("-2");
    expect(formatSignedQuantity(-2, "2.000")).toBe("-2");
    expect(formatSignedQuantity(1.25)).toBe("+1.25");
    expect(formatSignedQuantity(0, "0.000")).toBe("0");
    expect(
      formatSignedQuantity(1.2345678901234567, "1.234567890123456789"),
    ).toBe("+1.234567890123456789");
  });
});
