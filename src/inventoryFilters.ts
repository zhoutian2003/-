import type { InventoryRow, Item } from "./types";

export type InventoryRecyclingFilter = "required" | "none";
export type InventoryStatusFilter = "low" | "normal";

export interface InventoryFilters {
  categories: string[];
  recycling: InventoryRecyclingFilter[];
  statuses: InventoryStatusFilter[];
}

type CategoryRecyclingFilterRow = Pick<
  InventoryRow,
  "category" | "requiresRecycling"
>;
type InventoryFilterRow = CategoryRecyclingFilterRow &
  Pick<InventoryRow, "lowStock">;
type InventorySearchRow = Pick<InventoryRow, "category" | "name" | "sku">;
type ItemMasterSearchRow = Pick<Item, "name" | "sku">;

const recyclingValues = new Set<InventoryRecyclingFilter>(["required", "none"]);
const statusValues = new Set<InventoryStatusFilter>(["low", "normal"]);

export function createEmptyInventoryFilters(): InventoryFilters {
  return {
    categories: [],
    recycling: [],
    statuses: [],
  };
}

export function getInventoryCategoryFilterOptions<
  T extends CategoryRecyclingFilterRow,
>(rows: T[]) {
  return Array.from(
    new Set(rows.map((row) => row.category.trim()).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b, "zh-CN"));
}

export function applyCategoryRecyclingFilters<
  T extends CategoryRecyclingFilterRow,
>(rows: T[], filters: Pick<InventoryFilters, "categories" | "recycling">) {
  const categorySet = new Set(filters.categories);
  const recyclingSet = new Set(filters.recycling);

  return rows.filter((row) => {
    if (categorySet.size > 0 && !categorySet.has(row.category.trim()))
      return false;

    const recyclingValue: InventoryRecyclingFilter = row.requiresRecycling
      ? "required"
      : "none";
    if (recyclingSet.size > 0 && !recyclingSet.has(recyclingValue))
      return false;

    return true;
  });
}

export function applyInventoryFilters<T extends InventoryFilterRow>(
  rows: T[],
  filters: InventoryFilters,
) {
  const statusSet = new Set(filters.statuses);

  return applyCategoryRecyclingFilters(rows, filters).filter((row) => {
    const statusValue: InventoryStatusFilter = row.lowStock ? "low" : "normal";
    if (statusSet.size > 0 && !statusSet.has(statusValue)) return false;

    return true;
  });
}

export function applyInventorySearch<T extends InventorySearchRow>(
  rows: T[],
  rawQuery: string,
) {
  return applySearch(rows, rawQuery, (row) => [
    row.category,
    row.name,
    row.sku,
    `${row.category}${row.name}`,
    `${row.name}${row.sku}`,
    `${row.category}${row.name}${row.sku}`,
  ]);
}

export function applyItemMasterSearch<T extends ItemMasterSearchRow>(
  rows: T[],
  rawQuery: string,
) {
  return applySearch(rows, rawQuery, (row) => [
    row.name,
    row.sku,
    `${row.name}${row.sku}`,
  ]);
}

function applySearch<T>(
  rows: T[],
  rawQuery: string,
  valuesForRow: (row: T) => string[],
) {
  const query = normalizeSearchCompact(rawQuery);
  if (!query) return rows;

  return rows
    .map((row, index) => {
      const values = valuesForRow(row);
      const scores = values
        .map((value) => fuzzySearchScore(normalizeSearchCompact(value), query))
        .filter((score): score is number => score !== null);
      if (!scores.length) return null;
      return { row, score: Math.min(...scores), index };
    })
    .filter((match): match is { row: T; score: number; index: number } =>
      Boolean(match),
    )
    .sort((left, right) => left.score - right.score || left.index - right.index)
    .map((match) => match.row);
}

export function parseInventoryFilters(
  rawValue: string | null,
  availableCategories?: readonly string[],
) {
  if (!rawValue) return createEmptyInventoryFilters();

  try {
    return normalizeInventoryFilters(JSON.parse(rawValue), availableCategories);
  } catch {
    return createEmptyInventoryFilters();
  }
}

export function normalizeInventoryFilters(
  input: unknown,
  availableCategories?: readonly string[],
): InventoryFilters {
  if (!isRecord(input)) return createEmptyInventoryFilters();

  const selectedCategories = new Set(
    uniqueStrings(input.categories)
      .map((category) => category.trim())
      .filter(Boolean),
  );
  const categories = availableCategories
    ? availableCategories.filter((category) => selectedCategories.has(category))
    : Array.from(selectedCategories);

  return {
    categories,
    recycling: uniqueStrings(input.recycling).filter(
      isInventoryRecyclingFilter,
    ),
    statuses: uniqueStrings(input.statuses).filter(isInventoryStatusFilter),
  };
}

export function inventoryFiltersAreEmpty(filters: InventoryFilters) {
  return (
    filters.categories.length === 0 &&
    filters.recycling.length === 0 &&
    filters.statuses.length === 0
  );
}

export function inventoryFiltersEqual(
  left: InventoryFilters,
  right: InventoryFilters,
) {
  return (
    arraysEqual(left.categories, right.categories) &&
    arraysEqual(left.recycling, right.recycling) &&
    arraysEqual(left.statuses, right.statuses)
  );
}

function uniqueStrings(value: unknown) {
  if (!Array.isArray(value)) return [];
  return Array.from(
    new Set(value.filter((item): item is string => typeof item === "string")),
  );
}

function isInventoryRecyclingFilter(
  value: string,
): value is InventoryRecyclingFilter {
  return recyclingValues.has(value as InventoryRecyclingFilter);
}

function isInventoryStatusFilter(
  value: string,
): value is InventoryStatusFilter {
  return statusValues.has(value as InventoryStatusFilter);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function arraysEqual<T>(left: T[], right: T[]) {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function normalizeSearch(value: string) {
  return value.trim().toLocaleLowerCase("zh-CN");
}

function normalizeSearchCompact(value: string) {
  return normalizeSearch(value).replace(/\s+/g, "");
}

function fuzzySearchScore(value: string, query: string): number | null {
  if (!value) return null;
  if (value === query) return 0;
  if (value.startsWith(query)) return 10 + (value.length - query.length) / 100;

  const includedAt = value.indexOf(query);
  if (includedAt >= 0)
    return 20 + includedAt + (value.length - query.length) / 100;

  const sequenceScore = orderedCharacterScore(value, query);
  if (sequenceScore !== null) return 40 + sequenceScore;

  return null;
}

function orderedCharacterScore(value: string, query: string): number | null {
  let searchFrom = 0;
  let firstMatch = -1;
  let previousMatch = -1;
  let gapTotal = 0;

  for (const character of Array.from(query)) {
    const matchIndex = value.indexOf(character, searchFrom);
    if (matchIndex < 0) return null;
    if (firstMatch < 0) firstMatch = matchIndex;
    if (previousMatch >= 0) gapTotal += matchIndex - previousMatch - 1;
    previousMatch = matchIndex;
    searchFrom = matchIndex + character.length;
  }

  return firstMatch + gapTotal + (value.length - query.length) / 100;
}
