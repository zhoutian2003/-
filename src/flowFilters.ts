import type { Movement, RecyclingRecord } from "./types";
import { movementFlowLabel } from "./movementFlow";

export type MovementTypeFilter = Movement["movementType"];

export interface RecyclingHistoryFilters {
  categories: string[];
  outboundDates: string[];
  recoveredDates: string[];
  operators: string[];
}

export interface MovementFilters {
  dates: string[];
  departments: string[];
  categories: string[];
  types: MovementTypeFilter[];
  flows: string[];
}

interface RecyclingHistoryFilterOptions {
  categories: readonly string[];
  outboundDates: readonly string[];
  recoveredDates: readonly string[];
  operators: readonly string[];
}

interface MovementFilterOptions {
  dates: readonly string[];
  departments: readonly string[];
  categories: readonly string[];
  types: readonly MovementTypeFilter[];
  flows: readonly string[];
}

type RecyclingHistoryFilterRow = Pick<
  RecyclingRecord,
  "category" | "outboundAt" | "recoveredAt" | "recoveryOperatorName"
>;
type MovementFilterRow = Pick<
  Movement,
  "createdAt" | "departmentName" | "category" | "movementType" | "flowType"
>;

const movementTypeValues: MovementTypeFilter[] = [
  "inbound",
  "outbound",
  "adjustment",
];
const movementTypeLabels: Record<MovementTypeFilter, string> = {
  inbound: "入库",
  outbound: "出库",
  adjustment: "调整",
};

export function createEmptyRecyclingHistoryFilters(): RecyclingHistoryFilters {
  return {
    categories: [],
    outboundDates: [],
    recoveredDates: [],
    operators: [],
  };
}

export function createEmptyMovementFilters(): MovementFilters {
  return {
    dates: [],
    departments: [],
    categories: [],
    types: [],
    flows: [],
  };
}

export function getTextFilterOptions<T>(
  rows: readonly T[],
  getValue: (row: T) => string | null | undefined,
) {
  return Array.from(
    new Set(
      rows.map((row) => normalizeTextValue(getValue(row))).filter(Boolean),
    ),
  ).sort((left, right) => left.localeCompare(right, "zh-CN"));
}

export function getDateFilterOptions<T>(
  rows: readonly T[],
  getValue: (row: T) => string | null | undefined,
) {
  return Array.from(
    new Set(
      rows
        .map((row) => normalizeDateValue(getValue(row)).slice(0, 4))
        .filter(Boolean),
    ),
  ).sort((left, right) => right.localeCompare(left));
}

export function getMovementTypeFilterOptions<
  T extends Pick<Movement, "movementType">,
>(rows: readonly T[]): MovementTypeFilter[] {
  const presentTypes = new Set(rows.map((row) => row.movementType));
  return movementTypeValues.filter((type) => presentTypes.has(type));
}

export function applyRecyclingHistoryFilters<
  T extends RecyclingHistoryFilterRow,
>(rows: readonly T[], filters: RecyclingHistoryFilters) {
  const categorySet = new Set(filters.categories);
  const outboundDateSet = new Set(filters.outboundDates);
  const recoveredDateSet = new Set(filters.recoveredDates);
  const operatorSet = new Set(filters.operators);

  return rows.filter((row) => {
    if (categorySet.size > 0 && !categorySet.has(row.category.trim()))
      return false;
    if (
      outboundDateSet.size > 0 &&
      !dateMatchesFilter(row.outboundAt, outboundDateSet)
    )
      return false;
    if (
      recoveredDateSet.size > 0 &&
      !dateMatchesFilter(row.recoveredAt, recoveredDateSet)
    )
      return false;
    if (
      operatorSet.size > 0 &&
      !operatorSet.has(row.recoveryOperatorName.trim())
    )
      return false;
    return true;
  });
}

export function applyMovementFilters<T extends MovementFilterRow>(
  rows: readonly T[],
  filters: MovementFilters,
) {
  const dateSet = new Set(filters.dates);
  const departmentSet = new Set(filters.departments);
  const categorySet = new Set(filters.categories);
  const typeSet = new Set(filters.types);
  const flowSet = new Set(filters.flows);

  return rows.filter((row) => {
    if (dateSet.size > 0 && !dateMatchesFilter(row.createdAt, dateSet))
      return false;
    if (departmentSet.size > 0 && !departmentSet.has(row.departmentName.trim()))
      return false;
    if (categorySet.size > 0 && !categorySet.has(row.category.trim()))
      return false;
    if (typeSet.size > 0 && !typeSet.has(row.movementType)) return false;
    if (flowSet.size > 0 && !flowSet.has(movementFlowLabel(row.flowType)))
      return false;
    return true;
  });
}

export function normalizeRecyclingHistoryFilters(
  filters: RecyclingHistoryFilters,
  availableOptions: RecyclingHistoryFilterOptions,
): RecyclingHistoryFilters {
  return {
    categories: keepAvailableValues(
      filters.categories,
      availableOptions.categories,
    ),
    outboundDates: keepAvailableValues(
      filters.outboundDates,
      availableOptions.outboundDates,
    ),
    recoveredDates: keepAvailableValues(
      filters.recoveredDates,
      availableOptions.recoveredDates,
    ),
    operators: keepAvailableValues(
      filters.operators,
      availableOptions.operators,
    ),
  };
}

export function normalizeMovementFilters(
  filters: MovementFilters,
  availableOptions: MovementFilterOptions,
): MovementFilters {
  return {
    dates: keepAvailableValues(filters.dates, availableOptions.dates),
    departments: keepAvailableValues(
      filters.departments,
      availableOptions.departments,
    ),
    categories: keepAvailableValues(
      filters.categories,
      availableOptions.categories,
    ),
    types: keepAvailableMovementTypes(filters.types, availableOptions.types),
    flows: keepAvailableValues(filters.flows, availableOptions.flows),
  };
}

export function recyclingHistoryFiltersEqual(
  left: RecyclingHistoryFilters,
  right: RecyclingHistoryFilters,
) {
  return (
    arraysEqual(left.categories, right.categories) &&
    arraysEqual(left.outboundDates, right.outboundDates) &&
    arraysEqual(left.recoveredDates, right.recoveredDates) &&
    arraysEqual(left.operators, right.operators)
  );
}

export function movementFiltersEqual(
  left: MovementFilters,
  right: MovementFilters,
) {
  return (
    arraysEqual(left.dates, right.dates) &&
    arraysEqual(left.departments, right.departments) &&
    arraysEqual(left.categories, right.categories) &&
    arraysEqual(left.types, right.types) &&
    arraysEqual(left.flows, right.flows)
  );
}

export function formatDateFilterLabel(value: string) {
  if (/^\d{4}$/.test(value)) return `${value}年`;
  if (/^\d{4}-\d{2}$/.test(value))
    return `${value.slice(0, 4)}年${value.slice(5, 7)}月`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return `${value.slice(0, 4)}年${value.slice(5, 7)}月${value.slice(8, 10)}日`;
  }
  return value;
}

export function movementTypeLabel(type: MovementTypeFilter) {
  return movementTypeLabels[type];
}

export function dateMatchesFilter(
  rawDate: string | null | undefined,
  selectedValues: ReadonlySet<string>,
) {
  if (selectedValues.size === 0) return true;
  const normalizedDate = normalizeDateValue(rawDate);
  if (!normalizedDate) return false;
  const year = normalizedDate.slice(0, 4);

  for (const selectedValue of selectedValues) {
    if (/^\d{4}$/.test(selectedValue) && selectedValue === year) return true;
  }

  return false;
}

function normalizeTextValue(value: string | null | undefined) {
  return (value ?? "").trim();
}

function normalizeDateValue(value: string | null | undefined) {
  const match = (value ?? "").trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : "";
}

function keepAvailableValues(
  selectedValues: readonly string[],
  availableValues: readonly string[],
) {
  const selectedSet = new Set(
    selectedValues.map((value) => value.trim()).filter(Boolean),
  );
  return availableValues.filter((value) => selectedSet.has(value));
}

function keepAvailableMovementTypes(
  selectedValues: readonly MovementTypeFilter[],
  availableValues: readonly MovementTypeFilter[],
) {
  const selectedSet = new Set(selectedValues);
  return availableValues.filter((value) => selectedSet.has(value));
}

function arraysEqual<T>(left: readonly T[], right: readonly T[]) {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}
