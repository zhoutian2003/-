import { describe, expect, it } from "vitest";
import {
  applyCategoryRecyclingFilters,
  applyInventoryFilters,
  applyInventorySearch,
  applyItemMasterSearch,
  getInventoryCategoryFilterOptions,
  inventoryFiltersAreEmpty,
  normalizeInventoryFilters,
  parseInventoryFilters,
  type InventoryFilters,
} from "./inventoryFilters";

const rows = [
  row("工具", true, 1, "low-recycling"),
  row("工具", false, 0, "normal-no-recycling"),
  row("耗材", true, 0, "normal-recycling"),
  row("备件", false, 1, "low-no-recycling"),
];

describe("inventory filters", () => {
  it("returns all rows when no filters are selected", () => {
    expect(applyInventoryFilters(rows, filters())).toEqual(rows);
  });

  it("treats multiple selected categories as OR", () => {
    const result = applyInventoryFilters(
      rows,
      filters({ categories: ["工具", "耗材"] }),
    );

    expect(result.map((item) => item.name)).toEqual([
      "low-recycling",
      "normal-no-recycling",
      "normal-recycling",
    ]);
  });

  it("combines category, recycling, and status filters as AND", () => {
    const result = applyInventoryFilters(
      rows,
      filters({
        categories: ["工具", "备件"],
        recycling: ["none"],
        statuses: ["low"],
      }),
    );

    expect(result.map((item) => item.name)).toEqual(["low-no-recycling"]);
  });

  it("normalizes stored filter values and drops unavailable categories", () => {
    const normalized = normalizeInventoryFilters(
      {
        categories: ["工具", "不存在", "工具", ""],
        recycling: ["required", "bad"],
        statuses: ["normal", "invalid"],
      },
      ["耗材", "工具"],
    );

    expect(normalized).toEqual({
      categories: ["工具"],
      recycling: ["required"],
      statuses: ["normal"],
    });
  });

  it("returns empty filters for invalid stored JSON", () => {
    expect(
      inventoryFiltersAreEmpty(parseInventoryFilters("{bad json", ["工具"])),
    ).toBe(true);
  });

  it("lists category filter options from current inventory in Chinese sort order", () => {
    expect(getInventoryCategoryFilterOptions(rows)).toEqual([
      "备件",
      "工具",
      "耗材",
    ]);
  });

  it("searches inventory rows by category, item name, and sku", () => {
    const searchRows = [
      row("工具", true, 0, "手电钻", "16mm"),
      row("耗材", false, 0, "焊条", "J422"),
      row("备件", false, 0, "液压接头", "M20"),
    ];

    expect(
      applyInventorySearch(searchRows, "工具").map((item) => item.name),
    ).toEqual(["手电钻"]);
    expect(
      applyInventorySearch(searchRows, "焊条").map((item) => item.name),
    ).toEqual(["焊条"]);
    expect(
      applyInventorySearch(searchRows, "j422").map((item) => item.name),
    ).toEqual(["焊条"]);
  });

  it("searches across compact category, item name, and sku combinations", () => {
    const searchRows = [
      row("工具", true, 0, "手电钻", "16mm"),
      row("耗材", false, 0, "焊条", "J422"),
    ];

    expect(
      applyInventorySearch(searchRows, "耗材焊条J422").map((item) => item.name),
    ).toEqual(["焊条"]);
  });

  it("filters item master rows by category", () => {
    const result = applyCategoryRecyclingFilters(
      itemMasterRows(),
      filters({ categories: ["工具"] }),
    );

    expect(result.map((item) => item.name)).toEqual(["手电钻", "卷尺"]);
  });

  it("filters item master rows by recycling requirement", () => {
    const result = applyCategoryRecyclingFilters(
      itemMasterRows(),
      filters({ recycling: ["required"] }),
    );

    expect(result.map((item) => item.name)).toEqual(["手电钻"]);
  });

  it("combines item master category and recycling filters as AND", () => {
    const result = applyCategoryRecyclingFilters(
      itemMasterRows(),
      filters({ categories: ["工具"], recycling: ["none"] }),
    );

    expect(result.map((item) => item.name)).toEqual(["卷尺"]);
  });

  it("searches item master rows by item name and sku", () => {
    const rows = itemMasterRows();

    expect(
      applyItemMasterSearch(rows, "焊条").map((item) => item.name),
    ).toEqual(["焊条"]);
    expect(
      applyItemMasterSearch(rows, "j422").map((item) => item.name),
    ).toEqual(["焊条"]);
  });

  it("does not search item master rows by category", () => {
    expect(applyItemMasterSearch(itemMasterRows(), "工具")).toEqual([]);
  });
});

function filters(overrides: Partial<InventoryFilters> = {}): InventoryFilters {
  return {
    categories: [],
    recycling: [],
    statuses: [],
    ...overrides,
  };
}

function row(
  category: string,
  requiresRecycling: boolean,
  lowStock: 0 | 1,
  name: string,
  sku = "",
) {
  return {
    category,
    requiresRecycling,
    lowStock,
    name,
    sku,
  };
}

function itemMasterRows() {
  return [
    itemMasterRow("工具", true, "手电钻", "16mm"),
    itemMasterRow("耗材", false, "焊条", "J422"),
    itemMasterRow("工具", false, "卷尺", "5m"),
  ];
}

function itemMasterRow(
  category: string,
  requiresRecycling: boolean,
  name: string,
  sku = "",
) {
  return {
    category,
    requiresRecycling,
    name,
    sku,
  };
}
