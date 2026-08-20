export type MovementType = "inbound" | "outbound" | "adjustment";
export type SourceType = "purchase" | "other";
export type OutboundMode = "consume" | "transfer";

export interface LoginInput {
  username: string;
  password: string;
}

export interface ItemInput {
  id?: number;
  name: string;
  sku?: string;
  category: string;
  unit: string;
  minStock?: number;
  requiresRecycling?: boolean;
  notes?: string;
}

export interface UserInput {
  username?: string;
  displayName?: string;
  departmentId?: number;
  password?: string;
}

export interface UserUpdateInput {
  displayName?: string;
  departmentId?: number;
  active?: boolean;
}

export interface UserPasswordInput {
  password?: string;
}

export interface ManualInboundInput {
  itemId?: number;
  itemName?: string;
  sku?: string;
  category: string;
  unit: string;
  quantity: number;
  unitPrice?: number;
  supplierName: string;
  totalAmount: number;
  purchasedAt?: string;
  requiresRecycling: boolean;
  notes?: string;
}

export interface PurchaseInboundUpdateInput extends ManualInboundInput {
  changeReason: string;
}

export interface RawMaterialReceiptLineInput {
  id?: number;
  specification: string;
  unit: string;
  quantity: number;
}

export interface RawMaterialReceiptGroupInput {
  id?: number;
  name: string;
  supplierName: string;
  documentWeight: RawMaterialWeightInput;
  unitPrice: number;
  weighbridgeWeight: RawMaterialWeightInput;
  lines: RawMaterialReceiptLineInput[];
}

export interface RawMaterialReceiptInput {
  receiptDate: string;
  vehicleNumber: string;
  groups: RawMaterialReceiptGroupInput[];
}

export interface RawMaterialReceiptFilters {
  startDate?: string;
  endDate?: string;
}

export interface OutboundInput {
  itemId: number;
  quantity: number;
  outboundAt?: string;
  usagePersonName?: string;
  reason?: string;
  notes?: string;
  mode?: OutboundMode;
  toDepartmentId?: number;
}

export interface BatchOutboundItemInput {
  itemId: number;
  quantity: number;
}

export interface BatchOutboundInput {
  items: BatchOutboundItemInput[];
  outboundAt?: string;
  usagePersonName?: string;
  notes?: string;
  mode?: OutboundMode;
  toDepartmentId?: number;
}

export interface ProductOutboundComponentInput {
  itemId: number;
  quantity: number;
}

export interface ProductOutboundInput {
  productName: string;
  projectName: string;
  finishedQuantity?: number;
  outboundAt?: string;
  notes?: string;
  components: ProductOutboundComponentInput[];
}

export type ProductOutboundDraftInput = ProductOutboundInput;

export interface RecoverRecyclingRecordInput {
  recoveredAt?: string;
  quantity: number;
}

export interface RecoverRecyclingRecordGroupInput extends RecoverRecyclingRecordInput {
  recordIds: number[];
}

export interface ApiErrorResponse {
  error: string;
  details?: unknown;
}
import type { RawMaterialWeightInput } from "./weight";
