import type { RecyclingRecord } from "./types";
import { normalizeQuantity } from "./quantity";

export interface GroupedRecyclingRecord extends RecyclingRecord {
  recordIds: number[];
}

export function groupPendingRecyclingRecords(
  records: RecyclingRecord[],
): GroupedRecyclingRecord[] {
  const groups = new Map<string, GroupedRecyclingRecord>();

  for (const record of records) {
    if (record.recoveredAt) continue;

    const key = pendingRecyclingGroupKey(record);
    const group = groups.get(key);
    if (group) {
      group.quantity = normalizeQuantity(
        group.quantity + Number(record.quantity),
      );
      group.recordIds.push(record.id);
      continue;
    }

    groups.set(key, {
      ...record,
      quantity: Number(record.quantity),
      recordIds: [record.id],
    });
  }

  return [...groups.values()];
}

function pendingRecyclingGroupKey(record: RecyclingRecord) {
  return JSON.stringify([
    outboundDateKey(record.outboundAt),
    record.usagePersonName,
    record.category,
    record.itemName,
    record.sku,
    record.outboundNotes,
  ]);
}

function outboundDateKey(value: string) {
  return value.slice(0, 10);
}
