import { describe, expect, it } from "vitest";
import {
  beijingDateToUtcDateTime,
  formatBeijingDate,
  formatBeijingDateTime,
  utcToBeijing,
} from "./time";

describe("Beijing time helpers", () => {
  it("converts UTC timestamps to Beijing time", () => {
    expect(utcToBeijing("2026-07-04 07:41:59")).toBe("2026-07-04 15:41:59");
  });

  it("formats Date values in Beijing time", () => {
    expect(formatBeijingDateTime(new Date("2026-07-04T07:41:59.000Z"))).toBe(
      "2026-07-04 15:41:59",
    );
  });

  it("formats Date values as Beijing dates", () => {
    expect(formatBeijingDate(new Date("2026-07-04T16:30:00.000Z"))).toBe(
      "2026-07-05",
    );
  });

  it("converts Beijing dates to UTC datetime values", () => {
    expect(beijingDateToUtcDateTime("2026-07-05")).toBe("2026-07-04 16:00:00");
  });
});
