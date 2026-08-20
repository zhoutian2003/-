import { describe, expect, it } from "vitest";
import type { RawMaterialReceipt, SupplierPurchase } from "./types";
import {
  applySupplierPurchaseFilters,
  applySupplierRawMaterialFilters,
  missingSupplierKey,
  normalizeSupplierManagementFilters,
  supplierPurchaseMonthOptions,
  supplierPurchaseSupplierOptions,
  supplierPurchaseYearOptions,
  supplierRawMaterialSupplierOptions,
} from "./supplierPurchases";

const purchases = [
  purchase(1, "乙供应商", "2026-01-02T08:00:00", 20),
  purchase(2, null, "2025-12-01T08:00:00", null),
  purchase(3, "甲供应商", "2026-02-01T08:00:00", 30),
  purchase(4, "甲供应商", "2026-02-01T08:00:00", 10),
];
const rawMaterials = [
  rawMaterial(1, "原料供应商", "2024-03-01"),
  rawMaterial(2, "甲供应商", "2026-03-02"),
];

describe("supplier purchase helpers", () => {
  it("builds combined years and separate supplier options", () => {
    expect(supplierPurchaseYearOptions(purchases, rawMaterials)).toEqual([
      "2026",
      "2025",
      "2024",
    ]);
    expect(supplierPurchaseMonthOptions(purchases, rawMaterials)).toEqual([
      "01",
      "02",
      "03",
      "12",
    ]);
    expect(
      supplierPurchaseMonthOptions(purchases, rawMaterials, ["2026"]),
    ).toEqual(["01", "02", "03"]);
    expect(
      supplierPurchaseMonthOptions(purchases, rawMaterials, ["2024"]),
    ).toEqual(["03"]);
    const purchaseOptions = supplierPurchaseSupplierOptions(purchases);
    expect(purchaseOptions).toEqual([
      { value: "supplier:甲供应商", label: "甲供应商" },
      { value: "supplier:乙供应商", label: "乙供应商" },
      {
        value: missingSupplierKey,
        label: "未填写供应商",
      },
    ]);
    expect(purchaseOptions.at(-1)).toEqual({
      value: missingSupplierKey,
      label: "未填写供应商",
    });
    expect(supplierRawMaterialSupplierOptions(rawMaterials)).toEqual([
      { value: "supplier:甲供应商", label: "甲供应商" },
      { value: "supplier:原料供应商", label: "原料供应商" },
    ]);
    expect(supplierPurchaseSupplierOptions(purchases, ["2026"])).toEqual([
      { value: "supplier:甲供应商", label: "甲供应商" },
      { value: "supplier:乙供应商", label: "乙供应商" },
    ]);
    expect(
      supplierPurchaseSupplierOptions(purchases, ["2026"], ["01"]),
    ).toEqual([{ value: "supplier:乙供应商", label: "乙供应商" }]);
    expect(
      supplierPurchaseSupplierOptions(purchases, ["2026", "2025"]),
    ).toEqual(purchaseOptions);
    expect(supplierRawMaterialSupplierOptions(rawMaterials, ["2026"])).toEqual([
      { value: "supplier:甲供应商", label: "甲供应商" },
    ]);
    expect(
      supplierRawMaterialSupplierOptions(rawMaterials, ["2026"], ["03"]),
    ).toEqual([{ value: "supplier:甲供应商", label: "甲供应商" }]);
    expect(
      supplierRawMaterialSupplierOptions(rawMaterials, ["2026", "2024"]),
    ).toEqual([
      { value: "supplier:甲供应商", label: "甲供应商" },
      { value: "supplier:原料供应商", label: "原料供应商" },
    ]);
  });

  it("filters individual suppliers and sorts all suppliers by date", () => {
    expect(
      applySupplierPurchaseFilters(purchases, {
        years: ["2026"],
        months: ["02"],
        supplier: "supplier:甲供应商",
      }).map((row) => row.id),
    ).toEqual([4, 3]);
    expect(
      applySupplierRawMaterialFilters(rawMaterials, {
        years: ["2024"],
        months: ["03"],
        supplier: "supplier:原料供应商",
      }).map((row) => row.id),
    ).toEqual([1]);
    expect(
      applySupplierPurchaseFilters(purchases, {
        years: ["2026"],
        months: ["01", "02"],
        supplier: "",
      }).map((row) => row.id),
    ).toEqual([4, 3, 1]);

    expect(
      applySupplierPurchaseFilters(purchases, {
        years: ["2025"],
        months: [],
        supplier: missingSupplierKey,
      }).map((row) => row.id),
    ).toEqual([2]);

    expect(
      applySupplierPurchaseFilters(purchases, {
        years: [],
        months: [],
        supplier: "",
      }).map((row) => row.id),
    ).toEqual([4, 3, 1, 2]);
    expect(
      applySupplierRawMaterialFilters(rawMaterials, {
        years: [],
        months: [],
        supplier: "",
      }).map((row) => row.id),
    ).toEqual([2, 1]);
  });

  it("sorts both sources by business date and then descending id", () => {
    const purchaseRows = [
      purchase(91, "乙供应商", "2026-08-07T23:59:59", 10),
      purchase(90, "甲供应商", "2026-08-08T23:59:59", 10),
      purchase(93, "甲供应商", "2026-08-08T01:00:00", 10),
      purchase(92, "丙供应商", "2026-08-08T12:00:00", 10),
    ];
    const rawMaterialRows = [
      rawMaterial(91, "乙供应商", "2026-08-07"),
      rawMaterial(90, "甲供应商", "2026-08-08"),
      rawMaterial(93, "甲供应商", "2026-08-08"),
      rawMaterial(92, "丙供应商", "2026-08-08"),
    ];

    expect(
      applySupplierPurchaseFilters(purchaseRows, {
        years: [],
        months: [],
        supplier: "",
      }).map((row) => row.id),
    ).toEqual([93, 92, 90, 91]);
    expect(
      applySupplierPurchaseFilters(purchaseRows, {
        years: [],
        months: [],
        supplier: "supplier:甲供应商",
      }).map((row) => row.id),
    ).toEqual([93, 90]);
    expect(
      applySupplierRawMaterialFilters(rawMaterialRows, {
        years: [],
        months: [],
        supplier: "",
      }).map((row) => row.id),
    ).toEqual([93, 92, 90, 91]);
    expect(
      applySupplierRawMaterialFilters(rawMaterialRows, {
        years: [],
        months: [],
        supplier: "supplier:甲供应商",
      }).map((row) => row.id),
    ).toEqual([93, 90]);
  });

  it("resets months and suppliers unavailable in the selected period", () => {
    expect(
      normalizeSupplierManagementFilters(
        {
          years: ["2026", "2023"],
          months: ["02", "11"],
          purchaseSupplier: "supplier:不存在",
          rawMaterialSupplier: "supplier:也不存在",
        },
        purchases,
        rawMaterials,
      ),
    ).toEqual({
      years: ["2026"],
      months: ["02"],
      purchaseSupplier: "",
      rawMaterialSupplier: "",
    });

    expect(
      normalizeSupplierManagementFilters(
        {
          years: ["2025"],
          months: ["12"],
          purchaseSupplier: "supplier:乙供应商",
          rawMaterialSupplier: "supplier:甲供应商",
        },
        purchases,
        rawMaterials,
      ),
    ).toEqual({
      years: ["2025"],
      months: ["12"],
      purchaseSupplier: "",
      rawMaterialSupplier: "",
    });
  });
});

function purchase(
  id: number,
  supplierName: string | null,
  purchasedAt: string,
  amount: number | null,
): SupplierPurchase {
  return {
    id,
    supplierName,
    purchasedAt,
    itemName: `商品${id}`,
    sku: `M-${id}`,
    unit: "件",
    quantity: 2,
    unitPrice: amount === null ? null : amount / 2,
    amount,
    notes: "",
  };
}

function rawMaterial(
  id: number,
  supplierName: string,
  receiptDate: string,
): RawMaterialReceipt {
  return {
    id,
    receiptDate,
    vehicleNumber: `渝A${String(id).padStart(5, "0")}`,
    documentWeight: 10,
    documentWeightScale: 3,
    amount: 200,
    knownAmount: 200,
    unpricedGroupCount: 0,
    weighbridgeWeight: 10.2,
    weighbridgeWeightScale: 3,
    weightDifference: 0.2,
    weightDifferenceScale: 3,
    groups: [
      {
        id: id * 10,
        receiptId: id,
        position: 0,
        name: `原材料${id}`,
        supplierName,
        documentWeight: 10,
        documentWeightScale: 3,
        unitPrice: 20,
        amount: 200,
        weighbridgeWeight: 10.2,
        weighbridgeWeightScale: 3,
        weightDifference: 0.2,
        weightDifferenceScale: 3,
        lines: [
          {
            id: id * 100,
            groupId: id * 10,
            position: 0,
            specification: `R-${id}`,
            unit: "吨",
            quantity: 1,
          },
        ],
      },
    ],
    createdByName: "库房",
    updatedByName: "库房",
    createdAt: `${receiptDate}T08:00:00`,
    updatedAt: `${receiptDate}T08:00:00`,
  };
}
