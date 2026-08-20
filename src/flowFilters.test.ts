import { describe, expect, it } from "vitest";
import {
  applyMovementFilters,
  applyRecyclingHistoryFilters,
  createEmptyMovementFilters,
  createEmptyRecyclingHistoryFilters,
  dateMatchesFilter,
  formatDateFilterLabel,
  getDateFilterOptions,
  getMovementTypeFilterOptions,
  getTextFilterOptions,
  movementFiltersEqual,
  movementTypeLabel,
  normalizeMovementFilters,
  normalizeRecyclingHistoryFilters,
  recyclingHistoryFiltersEqual,
  type MovementFilters,
  type RecyclingHistoryFilters,
} from "./flowFilters";
import { movementFlowLabel } from "./movementFlow";
import type { Movement } from "./types";

const movementRows = [
  movement(
    1,
    "库房",
    "工具类",
    "inbound",
    "manual_inbound",
    "2026-07-07T09:00:00",
  ),
  movement(2, "电工组", "工具类", "outbound", "consume", "2026-07-15T10:00:00"),
  movement(
    3,
    "库房",
    "耗材类",
    "adjustment",
    "stock_adjustment",
    "2026-08-01 11:00:00",
  ),
  movement(
    4,
    "库房",
    "备件类",
    "inbound",
    "manual_inbound",
    "2025-12-31T12:00:00",
  ),
  movement(
    5,
    "电工组",
    "工具类",
    "inbound",
    "manual_inbound",
    "2026-07-07T13:00:00",
  ),
];

const recyclingRows = [
  recycling(1, "工具类", "2026-07-07T09:00:00", "2026-07-08T10:00:00", "老板"),
  recycling(2, "工具类", "2026-07-10T09:00:00", null, ""),
  recycling(3, "耗材类", "2026-08-01T09:00:00", "2026-08-02T10:00:00", "员工"),
  recycling(4, "工具类", "2025-12-31T09:00:00", "2026-01-01T10:00:00", "老板"),
];

describe("flow filters", () => {
  it("builds unique year options from dates", () => {
    expect(getDateFilterOptions(movementRows, (row) => row.createdAt)).toEqual([
      "2026",
      "2025",
    ]);
  });

  it("matches only four-digit year filters", () => {
    expect(dateMatchesFilter("2026-07-07T09:00:00", new Set(["2026"]))).toBe(
      true,
    );
    expect(dateMatchesFilter("2026-07-07T09:00:00", new Set(["2026-07"]))).toBe(
      false,
    );
    expect(
      dateMatchesFilter("2026-07-07T09:00:00", new Set(["2026-07-07"])),
    ).toBe(false);
    expect(dateMatchesFilter("2026-07-07T09:00:00", new Set(["2025"]))).toBe(
      false,
    );
    expect(dateMatchesFilter(null, new Set(["2026"]))).toBe(false);
  });

  it("filters movements with OR inside a field and AND across fields", () => {
    const result = applyMovementFilters(
      movementRows,
      movementFilters({
        dates: ["2026"],
        departments: ["库房"],
        categories: ["工具类", "耗材类"],
        types: ["inbound", "adjustment"],
        flows: ["采购入库", "库存调整"],
      }),
    );

    expect(result.map((row) => row.id)).toEqual([1, 3]);
  });

  it("filters movements by year selections", () => {
    expect(
      applyMovementFilters(
        movementRows,
        movementFilters({ dates: ["2026"] }),
      ).map((row) => row.id),
    ).toEqual([1, 2, 3, 5]);
    expect(
      applyMovementFilters(
        movementRows,
        movementFilters({ dates: ["2025"] }),
      ).map((row) => row.id),
    ).toEqual([4]);
    expect(
      applyMovementFilters(
        movementRows,
        movementFilters({ dates: ["2026-07"] }),
      ).map((row) => row.id),
    ).toEqual([]);
  });

  it("filters recycling history by category, outbound date, recovered date, and operator", () => {
    const result = applyRecyclingHistoryFilters(
      recyclingRows,
      recyclingFilters({
        categories: ["工具类"],
        outboundDates: ["2026"],
        recoveredDates: ["2026"],
        operators: ["老板"],
      }),
    );

    expect(result.map((row) => row.id)).toEqual([1]);
  });

  it("does not match unrecovered recycling rows when recovered date is selected", () => {
    const result = applyRecyclingHistoryFilters(
      recyclingRows,
      recyclingFilters({ recoveredDates: ["2026"] }),
    );

    expect(result.map((row) => row.id)).toEqual([1, 3, 4]);
  });

  it("normalizes filters against currently available options", () => {
    const movementNormalized = normalizeMovementFilters(
      movementFilters({
        dates: ["2026", "2026-07", "2024"],
        departments: ["库房", "不存在"],
        categories: ["工具类", "不存在"],
        types: ["outbound", "adjustment"],
        flows: ["采购入库", "不存在"],
      }),
      {
        dates: ["2026"],
        departments: ["库房", "电工组"],
        categories: ["工具类"],
        types: ["inbound", "outbound"],
        flows: ["采购入库", "直接使用"],
      },
    );

    expect(movementNormalized).toEqual({
      dates: ["2026"],
      departments: ["库房"],
      categories: ["工具类"],
      types: ["outbound"],
      flows: ["采购入库"],
    });

    const recyclingNormalized = normalizeRecyclingHistoryFilters(
      recyclingFilters({
        categories: ["工具类", "不存在"],
        outboundDates: ["2026", "2026-07", "2024"],
        recoveredDates: ["2026", "2026-07-08", "2023"],
        operators: ["老板", "路人"],
      }),
      {
        categories: ["工具类"],
        outboundDates: ["2026"],
        recoveredDates: ["2026"],
        operators: ["老板"],
      },
    );

    expect(recyclingNormalized).toEqual({
      categories: ["工具类"],
      outboundDates: ["2026"],
      recoveredDates: ["2026"],
      operators: ["老板"],
    });
  });

  it("builds text and movement type options for filter dropdowns", () => {
    expect(
      getTextFilterOptions(recyclingRows, (row) => row.recoveryOperatorName),
    ).toEqual(["老板", "员工"]);
    expect(
      getTextFilterOptions(movementRows, (row) => row.departmentName),
    ).toEqual(["电工组", "库房"]);
    expect(
      getTextFilterOptions(movementRows, (row) =>
        movementFlowLabel(row.flowType),
      ),
    ).toEqual(["采购入库", "库存调整", "直接使用"]);
    expect(getMovementTypeFilterOptions(movementRows)).toEqual([
      "inbound",
      "outbound",
      "adjustment",
    ]);
    expect(movementTypeLabel("adjustment")).toBe("调整");
    expect(formatDateFilterLabel("2026")).toBe("2026年");
  });

  it("compares filter objects by selected values", () => {
    expect(
      movementFiltersEqual(createEmptyMovementFilters(), movementFilters()),
    ).toBe(true);
    expect(
      recyclingHistoryFiltersEqual(
        createEmptyRecyclingHistoryFilters(),
        recyclingFilters(),
      ),
    ).toBe(true);
    expect(
      movementFiltersEqual(
        movementFilters({ dates: ["2026"] }),
        movementFilters({ dates: ["2025"] }),
      ),
    ).toBe(false);
    expect(
      movementFiltersEqual(
        movementFilters({ departments: ["库房"] }),
        movementFilters({ departments: ["电工组"] }),
      ),
    ).toBe(false);
    expect(
      movementFiltersEqual(
        movementFilters({ flows: ["采购入库"] }),
        movementFilters({ flows: ["直接使用"] }),
      ),
    ).toBe(false);
  });
});

function movementFilters(
  overrides: Partial<MovementFilters> = {},
): MovementFilters {
  return {
    dates: [],
    departments: [],
    categories: [],
    types: [],
    flows: [],
    ...overrides,
  };
}

function recyclingFilters(
  overrides: Partial<RecyclingHistoryFilters> = {},
): RecyclingHistoryFilters {
  return {
    categories: [],
    outboundDates: [],
    recoveredDates: [],
    operators: [],
    ...overrides,
  };
}

function movement(
  id: number,
  departmentName: string,
  category: string,
  movementType: Movement["movementType"],
  flowType: Movement["flowType"],
  createdAt: string,
) {
  return {
    id,
    departmentName,
    category,
    movementType,
    flowType,
    createdAt,
  };
}

function recycling(
  id: number,
  category: string,
  outboundAt: string,
  recoveredAt: string | null,
  recoveryOperatorName: string,
) {
  return {
    id,
    category,
    outboundAt,
    recoveredAt,
    recoveryOperatorName,
  };
}
