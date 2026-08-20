import { describe, expect, it } from "vitest";
import { formatTwoDecimals } from "./numberFormat";

describe("two-decimal display formatting", () => {
  it("formats numeric and source-string money values to exactly two decimals", () => {
    expect(formatTwoDecimals(0)).toBe("0.00");
    expect(formatTwoDecimals("10")).toBe("10.00");
    expect(formatTwoDecimals("5.125")).toBe("5.13");
    expect(formatTwoDecimals("15.375")).toBe("15.38");
  });
});
