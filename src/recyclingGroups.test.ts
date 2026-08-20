import { describe, expect, it } from "vitest";
import { groupPendingRecyclingRecords } from "./recyclingGroups";
import type { RecyclingRecord } from "./types";

describe("recycling record grouping", () => {
  it("groups pending records by outbound date, person, item, sku, category, and notes", () => {
    const groups = groupPendingRecyclingRecords([
      record({ id: 3, quantity: 2 }),
      record({ id: 2, quantity: 1 }),
      record({ id: 1, quantity: 4, recoveredAt: "2020-06-03 00:00:00" }),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      id: 3,
      quantity: 3,
      recordIds: [3, 2],
    });
  });

  it("does not group records from different outbound dates", () => {
    const groups = groupPendingRecyclingRecords([
      record({ id: 2, outboundAt: "2020-06-03 00:00:00" }),
      record({ id: 1, outboundAt: "2020-06-02 00:00:00" }),
    ]);

    expect(groups.map((group) => group.recordIds)).toEqual([[2], [1]]);
  });

  it("does not group records with different outbound notes", () => {
    const groups = groupPendingRecyclingRecords([
      record({ id: 2, outboundNotes: "同一批" }),
      record({ id: 1, outboundNotes: "另一批" }),
    ]);

    expect(groups.map((group) => group.recordIds)).toEqual([[2], [1]]);
  });

  it("keeps underlying record ids in source order", () => {
    const groups = groupPendingRecyclingRecords([
      record({ id: 10 }),
      record({ id: 8 }),
      record({ id: 9, usagePersonName: "李四" }),
    ]);

    expect(groups[0].recordIds).toEqual([10, 8]);
    expect(groups[1].recordIds).toEqual([9]);
  });

  it("adds decimal group quantities without floating-point residue", () => {
    const groups = groupPendingRecyclingRecords([
      record({ id: 2, quantity: 0.1 }),
      record({ id: 1, quantity: 0.2 }),
    ]);

    expect(groups[0].quantity).toBe(0.3);
  });
});

function record(overrides: Partial<RecyclingRecord> = {}): RecyclingRecord {
  return {
    id: 1,
    itemId: 1,
    movementId: 1,
    itemName: "回收商品",
    sku: "R1",
    category: "工具类",
    unit: "件",
    usagePersonName: "张三",
    quantity: 1,
    outboundNotes: "同一批",
    outboundAt: "2020-06-02 00:00:00",
    recoveredAt: null,
    recoveryOperatorName: "",
    createdAt: "2020-06-02 00:00:00",
    updatedAt: "2020-06-02 00:00:00",
    ...overrides,
  };
}
