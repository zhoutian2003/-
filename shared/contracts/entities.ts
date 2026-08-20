export type UserRole = "boss" | "staff";

export interface Department {
  id: number;
  code: string;
  name: string;
  isWarehouse: boolean;
}

export interface CurrentUser {
  id: number;
  username: string;
  displayName: string;
  role: UserRole;
  departmentId: number | null;
  departmentName: string | null;
}

export interface ManagedUser {
  id: number;
  username: string;
  displayName: string;
  role: UserRole;
  departmentId: number | null;
  departmentName: string | null;
  active: boolean;
  isSystem: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Item {
  id: number;
  departmentId: number;
  departmentName: string;
  name: string;
  sku: string;
  category: string;
  unit: string;
  minStock: number;
  requiresRecycling: boolean;
  notes: string;
}

export interface ItemCategory {
  id: number;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierOption {
  id: number;
  name: string;
}

export interface SupplierPurchase {
  id: number;
  supplierName: string | null;
  purchasedAt: string;
  itemName: string;
  sku: string;
  unit: string;
  quantity: number;
  unitPrice: number | null;
  amount: number | null;
  sourceQuantity?: string | null;
  sourceUnitPrice?: string | null;
  sourceAmount?: string | null;
  notes: string;
}

export interface DepartmentRecentInboundRecord {
  id: number;
  itemId: number;
  registeredAt: string;
  operatorName: string;
  purchasedAt: string;
  category: string;
  itemName: string;
  sku: string;
  unit: string;
  requiresRecycling: boolean;
  quantity: number;
  unitPrice: number | null;
  amount: number | null;
  sourceQuantity: string | null;
  sourceUnitPrice: string | null;
  sourceAmount: string | null;
  supplierName: string | null;
  notes: string;
  sourceRowNumber: number | null;
  canEdit: boolean;
  editBlockedReason: string | null;
  usageStatus: "unused" | "consumed" | "reserved";
}

export interface PurchaseInboundSnapshot {
  id: number;
  itemId: number;
  purchasedAt: string;
  category: string;
  itemName: string;
  sku: string;
  unit: string;
  requiresRecycling: boolean;
  quantity: number;
  unitPrice: number | null;
  amount: number | null;
  supplierName: string | null;
  notes: string;
}

export interface PurchaseInboundAudit {
  id: number;
  movementId: number;
  action: "create" | "update";
  before: PurchaseInboundSnapshot | null;
  after: PurchaseInboundSnapshot;
  changeReason: string;
  changedByName: string;
  changedAt: string;
}

export interface DepartmentRecentInboundGroup {
  id: string;
  kind: "manual" | "excel";
  registeredAt: string;
  operatorName: string;
  batchId: number | null;
  originalFilename: string | null;
  sheetName: string | null;
  rowCount: number;
  totalQuantity: number;
  totalAmount: number | null;
  records: DepartmentRecentInboundRecord[];
}

export interface DepartmentRecentOutboundRecord {
  id: number;
  registeredAt: string;
  createdAt: string;
  departmentName: string;
  category: string;
  itemName: string;
  sku: string;
  unit: string;
  movementType: "outbound";
  flowType: string;
  quantityDelta: number;
  reason: string;
  notes: string;
  operatorName: string;
}

export interface InventoryRow extends Item {
  stock: number;
  reservedStock: number;
  availableStock: number;
  inboundAveragePrice: number | null;
  lowStock: 0 | 1;
}

export interface InventoryFlowDepartment {
  itemId: number;
  departmentId: number;
  departmentName: string;
  stock: number;
  reservedStock: number;
  availableStock: number;
  requiresRecycling: boolean;
}

export interface InventoryFlowMovement extends Movement {
  companyStockAfter: number;
}

export interface InventoryFlow {
  item: {
    category: string;
    name: string;
    sku: string;
    unit: string;
  };
  totalStock: number;
  totalReservedStock: number;
  totalAvailableStock: number;
  recyclingStatus: "required" | "none" | "mixed";
  departments: InventoryFlowDepartment[];
  movements: InventoryFlowMovement[];
}

export interface RawMaterialReceiptLine {
  id: number;
  groupId: number;
  position: number;
  specification: string;
  unit: string;
  quantity: number;
}

export interface RawMaterialReceiptGroup {
  id: number;
  receiptId: number;
  position: number;
  name: string;
  supplierName: string;
  documentWeight: number;
  documentWeightScale: number;
  unitPrice: number | null;
  amount: number | null;
  weighbridgeWeight: number;
  weighbridgeWeightScale: number;
  weightDifference: number;
  weightDifferenceScale: number;
  lines: RawMaterialReceiptLine[];
}

export interface RawMaterialReceipt {
  id: number;
  receiptDate: string;
  vehicleNumber: string;
  documentWeight: number;
  documentWeightScale: number;
  amount: number | null;
  knownAmount: number;
  unpricedGroupCount: number;
  weighbridgeWeight: number;
  weighbridgeWeightScale: number;
  weightDifference: number;
  weightDifferenceScale: number;
  groups: RawMaterialReceiptGroup[];
  createdByName: string;
  updatedByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface RawMaterialReceiptAudit {
  id: number;
  receiptId: number;
  action: "create" | "update";
  before: RawMaterialReceipt | null;
  after: RawMaterialReceipt;
  changedByName: string;
  changedAt: string;
}

export type RawMaterialWeightMovementType =
  "inbound" | "outbound" | "adjustment" | "reversal";

export interface RawMaterialWeightMovement {
  id: number;
  receiptId: number | null;
  movementType: RawMaterialWeightMovementType;
  sourceType: string;
  sourceId: number | null;
  weightDelta: number;
  weightDeltaScale: number;
  reversalOfMovementId: number | null;
  reason: string;
  operatorName: string;
  occurredAt: string;
  createdAt: string;
}

export interface Movement {
  id: number;
  rowKey: string;
  itemId: number;
  itemName: string;
  sku: string;
  category: string;
  unit: string;
  departmentId: number;
  departmentName: string;
  relatedDepartmentId: number | null;
  relatedDepartmentName: string | null;
  movementType: "inbound" | "outbound" | "adjustment";
  flowType: string;
  sourceType: "purchase" | "other";
  quantityDelta: number;
  externalOrderNo: string | null;
  supplierName: string | null;
  unitPrice: number | null;
  amount: number | null;
  sourceQuantity?: string | null;
  sourceUnitPrice?: string | null;
  sourceAmount?: string | null;
  transactionId: number | null;
  businessType: string;
  valueScope: "external_in" | "internal" | "external_out" | "adjustment";
  transactionAmountDelta: number | null;
  costStatus: "valued" | "missing";
  reason: string;
  notes: string;
  operatorName: string;
  createdAt: string;
}

export interface UsagePerson {
  id: number;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProductOutboundComponent {
  id: number;
  productOutboundId: number;
  itemId: number;
  movementId: number;
  quantity: number;
  itemName: string;
  sku: string;
  category: string;
  unit: string;
  costAmount?: number | null;
}

export interface ProductOutbound {
  id: number;
  productName: string;
  projectName: string;
  sourceDepartmentId: number;
  sourceDepartmentName: string;
  finishedQuantity: number;
  notes: string;
  costAmount?: number | null;
  outboundAt: string;
  createdAt: string;
  components: ProductOutboundComponent[];
}

export type ProductOutboundDraftStatus = "pending" | "confirmed" | "cancelled";

export interface ProductOutboundDraftComponent {
  id: number;
  draftId: number;
  itemId: number;
  quantity: number;
  itemName: string;
  sku: string;
  category: string;
  unit: string;
}

export interface ProductOutboundDraft {
  id: number;
  productName: string;
  projectName: string;
  sourceDepartmentId: number;
  sourceDepartmentName: string;
  finishedQuantity: number;
  notes: string;
  outboundAt: string;
  status: ProductOutboundDraftStatus;
  confirmedProductOutboundId: number | null;
  createdByUserId: number | null;
  createdAt: string;
  updatedAt: string;
  confirmedAt: string | null;
  cancelledAt: string | null;
  components: ProductOutboundDraftComponent[];
}

export interface RecyclingRecord {
  id: number;
  itemId: number;
  movementId: number;
  itemName: string;
  sku: string;
  category: string;
  unit: string;
  usagePersonName: string;
  quantity: number;
  outboundNotes: string;
  outboundAt: string;
  recoveredAt: string | null;
  recoveryOperatorName: string;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseImportRow {
  rowNumber: number;
  purchasedAt: string;
  category: string;
  itemName: string;
  sku: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  sourceQuantity?: string;
  sourceUnitPrice?: string;
  sourceTotalAmount?: string;
  notes: string;
  supplierName: string;
  requiresRecycling: boolean;
}

export interface PurchaseImportIssue {
  rowNumber: number | null;
  column: string | null;
  message: string;
  severity: "error" | "warning";
}

export interface PurchaseImportDuplicateBatch {
  batchId: number;
  originalFilename: string;
  sheetName: string;
  operatorName: string;
  importedAt: string;
}

export interface PurchaseSheetSummary {
  rowCount: number;
  distinctItemCount: number;
  categoryCount: number;
  totalQuantity: number;
  totalAmount: number;
  dateFrom: string | null;
  dateTo: string | null;
  newItemCount: number;
  newSupplierCount: number;
}

export type PurchaseSheetPreviewStatus =
  "empty" | "invalid" | "ready" | "duplicate";

export interface PurchaseSheetPreview {
  sheetName: string;
  hidden: boolean;
  status: PurchaseSheetPreviewStatus;
  fingerprint: string | null;
  duplicateOfSheet: string | null;
  duplicateBatch: PurchaseImportDuplicateBatch | null;
  rows: PurchaseImportRow[];
  issues: PurchaseImportIssue[];
  summary: PurchaseSheetSummary;
}

export interface PurchaseWorkbookPreview {
  originalFilename: string;
  sheetCount: number;
  sheets: PurchaseSheetPreview[];
}

export interface PurchaseSheetCommitResult {
  batchId: number;
  sheetName: string;
  importedRows: number;
  totalQuantity: number;
  totalAmount: number;
  importedAt: string;
}
