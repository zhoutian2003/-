import { formatQuantity, normalizeQuantity } from "./quantity";

export function buildOutboundConfirmation(input: {
  itemName: string;
  unit: string;
  quantity: number;
  currentStock: number;
  targetLabel: string;
}) {
  const quantityLabel = (quantity: number) =>
    input.unit
      ? `${formatQuantity(quantity)} / ${input.unit}`
      : formatQuantity(quantity);
  return `确认登记出库：${input.itemName}，本次出库 ${quantityLabel(input.quantity)}；当前库存 ${quantityLabel(input.currentStock)}，出库后剩余 ${quantityLabel(normalizeQuantity(input.currentStock - input.quantity))}；${input.targetLabel}`;
}
