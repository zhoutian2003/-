import type { RawMaterialReceipt, SupplierPurchase } from "./types";

export const missingSupplierKey = "__missing_supplier__";
export const missingSupplierLabel = "未填写供应商";

export interface SupplierManagementFilters {
  years: string[];
  months: string[];
  purchaseSupplier: string;
  rawMaterialSupplier: string;
}

export interface SupplierSourceFilters {
  years: string[];
  months: string[];
  supplier: string;
}

export function createEmptySupplierManagementFilters(): SupplierManagementFilters {
  return {
    years: [],
    months: [],
    purchaseSupplier: "",
    rawMaterialSupplier: "",
  };
}

export function supplierKey(purchase: SupplierPurchase) {
  return supplierKeyFromName(purchase.supplierName);
}

export function supplierKeyFromName(supplierName: string | null | undefined) {
  const normalized = supplierName?.trim();
  return normalized ? `supplier:${normalized}` : missingSupplierKey;
}

export function supplierLabel(purchase: SupplierPurchase) {
  return supplierLabelFromName(purchase.supplierName);
}

export function supplierLabelFromName(supplierName: string | null | undefined) {
  return supplierName?.trim() || missingSupplierLabel;
}

export function supplierNameFromKey(key: string) {
  return key.startsWith("supplier:") ? key.slice("supplier:".length) : null;
}

export function supplierPurchaseYear(purchase: SupplierPurchase) {
  return recordYear(purchase.purchasedAt);
}

export function supplierPurchaseYearOptions(
  purchases: readonly SupplierPurchase[],
  rawMaterials: readonly RawMaterialReceipt[] = [],
) {
  return Array.from(
    new Set(
      [
        ...purchases.map((purchase) => recordYear(purchase.purchasedAt)),
        ...rawMaterials.map((receipt) => recordYear(receipt.receiptDate)),
      ].filter(Boolean),
    ),
  ).sort((left, right) => right.localeCompare(left));
}

export function supplierPurchaseMonthOptions(
  purchases: readonly SupplierPurchase[],
  rawMaterials: readonly RawMaterialReceipt[] = [],
  years: readonly string[] = [],
) {
  const selectedYears = new Set(years);
  return Array.from(
    new Set(
      [
        ...purchases.map((purchase) => purchase.purchasedAt),
        ...rawMaterials.map((receipt) => receipt.receiptDate),
      ]
        .filter(
          (value) =>
            selectedYears.size === 0 || selectedYears.has(recordYear(value)),
        )
        .map(recordMonth)
        .filter(Boolean),
    ),
  ).sort((left, right) => left.localeCompare(right));
}

export function supplierPurchaseSupplierOptions(
  purchases: readonly SupplierPurchase[],
  years: readonly string[] = [],
  months: readonly string[] = [],
) {
  const selectedYears = new Set(years);
  const selectedMonths = new Set(months);
  const labels = new Map<string, string>();
  for (const purchase of purchases) {
    if (!dateMatchesPeriod(purchase.purchasedAt, selectedYears, selectedMonths))
      continue;
    labels.set(supplierKey(purchase), supplierLabel(purchase));
  }

  return sortedSupplierOptions(labels);
}

export function supplierRawMaterialSupplierOptions(
  rawMaterials: readonly RawMaterialReceipt[],
  years: readonly string[] = [],
  months: readonly string[] = [],
) {
  const selectedYears = new Set(years);
  const selectedMonths = new Set(months);
  const labels = new Map<string, string>();
  for (const receipt of rawMaterials) {
    if (!dateMatchesPeriod(receipt.receiptDate, selectedYears, selectedMonths))
      continue;
    for (const group of receipt.groups) {
      if (!group.supplierName.trim()) continue;
      labels.set(
        supplierKeyFromName(group.supplierName),
        supplierLabelFromName(group.supplierName),
      );
    }
  }

  return sortedSupplierOptions(labels);
}

function sortedSupplierOptions(labels: ReadonlyMap<string, string>) {
  return Array.from(labels, ([value, label]) => ({ value, label })).sort(
    (left, right) => {
      if (left.value === missingSupplierKey) return 1;
      if (right.value === missingSupplierKey) return -1;
      return left.label.localeCompare(right.label, "zh-CN");
    },
  );
}

export function applySupplierPurchaseFilters(
  rows: readonly SupplierPurchase[],
  filters: SupplierSourceFilters,
) {
  const years = new Set(filters.years);
  const months = new Set(filters.months);
  return rows
    .filter((row) => {
      if (!dateMatchesPeriod(row.purchasedAt, years, months)) return false;
      return !filters.supplier || supplierKey(row) === filters.supplier;
    })
    .sort(comparePurchases);
}

export function applySupplierRawMaterialFilters(
  rows: readonly RawMaterialReceipt[],
  filters: SupplierSourceFilters,
) {
  const years = new Set(filters.years);
  const months = new Set(filters.months);
  return rows
    .filter((row) => dateMatchesPeriod(row.receiptDate, years, months))
    .map((row) => ({
      ...row,
      groups: filters.supplier
        ? row.groups.filter(
            (group) =>
              supplierKeyFromName(group.supplierName) === filters.supplier,
          )
        : row.groups,
    }))
    .filter((row) => row.groups.length > 0)
    .sort(compareRawMaterials);
}

export function normalizeSupplierManagementFilters(
  filters: SupplierManagementFilters,
  purchases: readonly SupplierPurchase[],
  rawMaterials: readonly RawMaterialReceipt[] = [],
): SupplierManagementFilters {
  const availableYears = new Set(
    supplierPurchaseYearOptions(purchases, rawMaterials),
  );
  const normalizedYears = filters.years.filter((year) =>
    availableYears.has(year),
  );
  const availableMonths = new Set(
    supplierPurchaseMonthOptions(purchases, rawMaterials, normalizedYears),
  );
  const normalizedMonths = filters.months.filter((month) =>
    availableMonths.has(month),
  );
  const purchaseSupplierOptions = supplierPurchaseSupplierOptions(
    purchases,
    normalizedYears,
    normalizedMonths,
  );
  const rawMaterialSupplierOptions = supplierRawMaterialSupplierOptions(
    rawMaterials,
    normalizedYears,
    normalizedMonths,
  );
  const purchaseSuppliers = new Set(
    purchaseSupplierOptions.map((option) => option.value),
  );
  const rawMaterialSuppliers = new Set(
    rawMaterialSupplierOptions.map((option) => option.value),
  );
  return {
    years: normalizedYears,
    months: normalizedMonths,
    purchaseSupplier:
      !filters.purchaseSupplier ||
      purchaseSuppliers.has(filters.purchaseSupplier)
        ? filters.purchaseSupplier
        : "",
    rawMaterialSupplier:
      !filters.rawMaterialSupplier ||
      rawMaterialSuppliers.has(filters.rawMaterialSupplier)
        ? filters.rawMaterialSupplier
        : "",
  };
}

export function supplierManagementFiltersEqual(
  left: SupplierManagementFilters,
  right: SupplierManagementFilters,
) {
  return (
    arraysEqual(left.years, right.years) &&
    arraysEqual(left.months, right.months) &&
    left.purchaseSupplier === right.purchaseSupplier &&
    left.rawMaterialSupplier === right.rawMaterialSupplier
  );
}

function recordYear(value: string) {
  return value.match(/^(\d{4})/)?.[1] ?? "";
}

function recordMonth(value: string) {
  return value.match(/^\d{4}-(0[1-9]|1[0-2])/)?.[1] ?? "";
}

function recordDate(value: string) {
  return value.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? value;
}

function dateMatchesPeriod(
  value: string,
  years: ReadonlySet<string>,
  months: ReadonlySet<string>,
) {
  if (years.size > 0 && !years.has(recordYear(value))) return false;
  return months.size === 0 || months.has(recordMonth(value));
}

function comparePurchases(left: SupplierPurchase, right: SupplierPurchase) {
  const dateOrder = recordDate(right.purchasedAt).localeCompare(
    recordDate(left.purchasedAt),
  );
  return dateOrder || right.id - left.id;
}

function compareRawMaterials(
  left: RawMaterialReceipt,
  right: RawMaterialReceipt,
) {
  const dateOrder = recordDate(right.receiptDate).localeCompare(
    recordDate(left.receiptDate),
  );
  return dateOrder || right.id - left.id;
}

function arraysEqual<T>(left: readonly T[], right: readonly T[]) {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}
