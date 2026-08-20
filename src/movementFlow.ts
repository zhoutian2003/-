export function movementFlowLabel(flowType: string | null | undefined) {
  const flow = (flowType ?? "").trim();
  const labels: Record<string, string> = {
    manual_inbound: "采购入库",
    transfer_out: "调拨出库",
    transfer_in: "调拨入库",
    consume: "直接使用",
    product_component: "成品耗用",
    product_inbound: "成品入库",
    shipment_outbound: "发货出库",
    stock_adjustment: "库存调整",
  };
  return labels[flow] ?? (flow || "-");
}
