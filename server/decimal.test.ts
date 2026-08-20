import { describe, expect, it } from "vitest";
import {
  addDecimals,
  canonicalDecimal,
  decimalDifferenceExceeds,
  multiplyDecimals,
  roundDecimal,
  subtractDecimals,
} from "./decimal";

describe("decimal helpers", () => {
  it("canonicalizes numeric values without insignificant zeroes", () => {
    expect(canonicalDecimal("001.230000")).toBe("1.23");
    expect(canonicalDecimal(1e-7)).toBe("0.0000001");
    expect(canonicalDecimal("-0.000")).toBe("0");
  });

  it("rounds half up at the requested storage scale", () => {
    expect(roundDecimal("1.2345", 3)).toBe("1.235");
    expect(roundDecimal("-1.2345", 3)).toBe("-1.235");
    expect(roundDecimal("0.1234567890123456789012345678906", 30)).toBe(
      "0.123456789012345678901234567891",
    );
  });

  it("adds, multiplies, and compares decimal values exactly", () => {
    expect(addDecimals(["0.1", "0.2", "0.0000000000000000001"])).toBe(
      "0.3000000000000000001",
    );
    const product = multiplyDecimals("1.23456789", "2.34567891");
    expect(product).toBe("2.8958998625361999");
    expect(
      decimalDifferenceExceeds(product, "2.8958998625361999", "0.01"),
    ).toBe(false);
    expect(decimalDifferenceExceeds(product, "2.88", "0.01")).toBe(true);
  });

  it("subtracts decimal values without binary floating-point residue", () => {
    expect(subtractDecimals("0.3", "0.1")).toBe("0.2");
    expect(subtractDecimals("0.2", "0.2")).toBe("0");
  });
});
