import type { AuthUser } from "../auth";
import type { AppDatabase } from "../db";
import {
  addDecimals,
  canonicalDecimal,
  compareDecimals,
  decimalScale,
  decimalToNumber,
  roundDecimal,
  subtractDecimals,
} from "../decimal";
import { hashPassword } from "../password";
import {
  beijingDateToUtcDateTime,
  formatBeijingDate,
  formatBeijingDateTime,
  utcToBeijing,
} from "../time";
import type {
  DepartmentRecentInboundGroup,
  DepartmentRecentInboundRecord,
  DepartmentRecentOutboundRecord,
  InventoryFlow,
  Movement,
  PurchaseInboundAudit,
  PurchaseInboundSnapshot,
  PurchaseImportRow,
  PurchaseSheetCommitResult,
} from "../../shared/contracts";
import type {
  BatchOutboundInput,
  ItemInput,
  ManualInboundInput,
  OutboundInput,
  PurchaseInboundUpdateInput,
  ProductOutboundDraftInput,
  ProductOutboundInput,
  RecoverRecyclingRecordGroupInput,
  RecoverRecyclingRecordInput,
  UserInput,
  UserPasswordInput,
  UserUpdateInput,
} from "../types";
import { AppError } from "../errors";
import { getOrCreateSupplier } from "./supplierRepository";

const systemUsernames = new Set(
  [
    process.env.BOSS_USERNAME || "boss",
    "warehouse",
    "diangong",
    "yeya",
    "xingzou",
    "buliao",
    "qita",
  ].map((username) => username.toLocaleLowerCase()),
);

interface DepartmentRow {
  id: number;
  code: string;
  name: string;
  is_warehouse: number | string;
}

interface ManagedUserRow {
  id: number;
  username: string;
  display_name: string;
  role: "boss" | "staff";
  department_id: number | null;
  departmentName: string | null;
  active: number | string;
  created_at: string;
  updated_at: string;
}

interface ItemRow {
  id: number;
  department_id: number;
  departmentName: string;
  name: string;
  sku: string;
  category: string;
  unit: string;
  min_stock: number;
  requires_recycling: number | string;
  notes: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

interface InventoryRow {
  id: number;
  name: string;
  sku: string;
  category: string;
  unit: string;
  minStock: number;
  requiresRecycling: number | string;
  notes: string;
  departmentId: number;
  departmentName: string;
  stock: number | string;
  reservedStock?: number | string;
  availableStock?: number | string;
  inboundAveragePrice: number | string | null;
  lowStock: number | string;
}

interface InventoryCostMovementRow {
  id: number | string;
  itemId: number | string;
  quantityDelta: number | string;
  supplierId: number | string | null;
  amount: number | string | null;
}

interface FifoCostLayer {
  quantity: string;
  amount: number | null;
  supplierId: number | null;
}

interface MovementRow {
  id: number;
  itemId: number;
  itemName: string;
  sku: string;
  category: string;
  unit: string;
  departmentId: number;
  departmentName: string;
  relatedDepartmentId: number | null;
  relatedDepartmentName: string | null;
  movementType: string;
  flowType: string;
  sourceType: string;
  quantityDelta: number | string;
  externalOrderNo: string | null;
  supplierName: string | null;
  amount: number | string | null;
  sourceQuantity: string | null;
  sourceUnitPrice: string | null;
  sourceAmount: string | null;
  transactionId: number | null;
  businessType: string | null;
  valueScope: string | null;
  reason: string;
  notes: string;
  operatorName: string;
  createdAt: string;
}

interface SupplierPurchaseRow {
  id: number;
  supplierName: string | null;
  purchasedAt: string;
  itemName: string;
  sku: string;
  unit: string;
  quantity: number | string;
  amount: number | string | null;
  sourceQuantity: string | null;
  sourceUnitPrice: string | null;
  sourceAmount: string | null;
  notes: string;
}

interface DepartmentRecentInboundRow {
  id: number | string;
  itemId: number | string;
  registeredAt: string;
  operatorName: string;
  purchasedAt: string;
  category: string;
  itemName: string;
  sku: string;
  unit: string;
  requiresRecycling: number | string;
  quantity: number | string;
  amount: number | string | null;
  rawText: string;
  sourceQuantity: string | null;
  sourceUnitPrice: string | null;
  sourceAmount: string | null;
  supplierName: string | null;
  notes: string;
  batchId: number | string | null;
  sourceRowNumber: number | string | null;
  originalFilename: string | null;
  sheetName: string | null;
  batchRowCount: number | string | null;
  batchTotalQuantity: number | string | null;
  batchTotalAmount: number | string | null;
}

interface PurchaseInboundTargetRow extends DepartmentRecentInboundRow {
  transactionId: number | string | null;
  departmentId: number | string;
  withinEditWindow: number | string;
}

interface PurchaseInboundAuditRow {
  id: number | string;
  movementId: number | string;
  action: "create" | "update";
  beforeJson: string | null;
  afterJson: string;
  changeReason: string;
  changedByName: string;
  changedAt: string;
}

interface PurchaseInboundUsageMovementRow {
  id: number | string;
  itemId: number | string;
  quantityDelta: number | string;
  createdAt: string;
}

type PurchaseInboundUsageStatus = "unused" | "consumed" | "reserved";

interface PurchaseInboundUsageLayer {
  id: number;
  originalQuantity: string;
  remainingQuantity: string;
}

interface DepartmentRecentOutboundRow {
  id: number | string;
  registeredAt: string;
  createdAt: string;
  departmentName: string;
  category: string;
  itemName: string;
  sku: string;
  unit: string;
  movementType: string;
  flowType: string;
  quantityDelta: number | string;
  reason: string;
  notes: string;
  operatorName: string;
}

interface ProductOutboundRow {
  id: number;
  product_name: string;
  project_name: string;
  source_department_id: number;
  sourceDepartmentName: string;
  finished_quantity: number | string;
  notes: string;
  outbound_at: string;
  created_at: string;
}

interface ProductOutboundComponentRow {
  id: number;
  product_outbound_id: number;
  item_id: number;
  movement_id: number;
  quantity: number | string;
  amount: number | string | null;
  itemName: string;
  sku: string;
  category: string;
  unit: string;
}

interface ProductOutboundCostRow {
  productOutboundId: number | string;
  amount: number | string | null;
}

type UsageInventorySourceItem = Pick<
  Awaited<ReturnType<typeof getItem>>,
  "name" | "sku" | "category" | "unit"
>;

type PreparedProductOutbound = {
  sourceDepartmentId: number;
  productName: string;
  projectName: string;
  finishedQuantity: number;
  outboundAt: string;
  createdAt: string;
  notes: string;
  components: Array<{ itemId: number; quantity: number }>;
  componentItems: Map<number, UsageInventorySourceItem>;
};

export type ProductOutboundListFilters = {
  departmentIds?: number[] | null;
  dates?: string[];
};

interface UsagePersonRow {
  id: number;
  name: string;
  created_at: string;
  updated_at: string;
}

interface ItemCategoryRow {
  id: number;
  name: string;
  createdAt: string;
  updatedAt: string;
}

interface RecyclingRecordRow {
  id: number;
  itemId: number;
  movementId: number;
  itemName: string;
  sku: string;
  category: string;
  unit: string;
  usagePersonName: string;
  quantity: number | string;
  outboundNotes: string;
  outboundAt: string;
  recoveredAt: string | null;
  recoveryOperatorName: string;
  createdAt: string;
  updatedAt: string;
}

interface RecyclingRecordForUpdateRow extends RecyclingRecordRow {
  outboundDate: string;
}

export async function listDepartments(db: AppDatabase) {
  const rows = await db
    .prepare(
      "SELECT id, code, name, is_warehouse FROM departments ORDER BY is_warehouse DESC, id",
    )
    .all<DepartmentRow>();
  return rows.map(mapDepartment);
}

export async function listUsers(db: AppDatabase) {
  const rows = await db
    .prepare(
      `
      SELECT
        u.id,
        u.username,
        u.display_name,
        u.role,
        u.department_id,
        d.name AS departmentName,
        u.active,
        u.created_at,
        u.updated_at
      FROM users u
      LEFT JOIN departments d ON d.id = u.department_id
      ORDER BY u.role = 'boss' DESC, u.active DESC, d.is_warehouse DESC, d.id, u.id
    `,
    )
    .all<ManagedUserRow>();
  return rows.map(mapManagedUser);
}

export async function createUser(db: AppDatabase, input: UserInput) {
  const username = usernameInput(input.username);
  const displayName = displayNameInput(input.displayName);
  const departmentId = await requireExistingDepartmentId(
    db,
    input.departmentId,
  );
  const password = passwordInput(input.password);

  if (isSystemUsername(username))
    throw new AppError(409, "系统内置账号名不能用于员工账号");
  await assertUsernameAvailable(db, username);

  const result = await db
    .prepare(
      `
      INSERT INTO users (username, password_hash, display_name, role, department_id, active)
      VALUES (?, ?, ?, 'staff', ?, 1)
    `,
    )
    .run(username, hashPassword(password), displayName, departmentId);

  return getManagedUser(db, result.insertId);
}

export async function updateUser(
  db: AppDatabase,
  idValue: number,
  input: UserUpdateInput,
) {
  const current = await getManagedUserRow(
    db,
    positiveInteger(idValue, "员工账号不存在"),
  );
  assertMutableUser(current);

  const displayName =
    input.displayName === undefined
      ? text(current.display_name)
      : displayNameInput(input.displayName);
  const departmentId =
    input.departmentId === undefined
      ? Number(current.department_id)
      : await requireExistingDepartmentId(db, input.departmentId);
  if (!departmentId) throw new AppError(400, "请选择部门");
  const active =
    input.active === undefined
      ? Boolean(Number(current.active))
      : booleanInput(input.active);

  await db
    .prepare(
      `
      UPDATE users
      SET display_name = ?, department_id = ?, active = ?, updated_at = UTC_TIMESTAMP()
      WHERE id = ?
    `,
    )
    .run(displayName, departmentId, active ? 1 : 0, current.id);

  return getManagedUser(db, current.id);
}

export async function resetUserPassword(
  db: AppDatabase,
  idValue: number,
  input: UserPasswordInput,
) {
  const current = await getManagedUserRow(
    db,
    positiveInteger(idValue, "员工账号不存在"),
  );
  assertMutableUser(current);
  const password = passwordInput(input.password);

  await db
    .prepare(
      "UPDATE users SET password_hash = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?",
    )
    .run(hashPassword(password), current.id);

  return getManagedUser(db, current.id);
}

export async function deleteUser(db: AppDatabase, idValue: number) {
  const current = await getManagedUserRow(
    db,
    positiveInteger(idValue, "员工账号不存在"),
  );
  assertMutableUser(current);

  await withTransaction(db, async (tx) => {
    for (const table of [
      "inventory_transactions",
      "stock_movements",
      "product_outbounds",
      "purchase_import_batches",
    ]) {
      await tx
        .prepare(
          `UPDATE ${table} SET operator_user_id = NULL WHERE operator_user_id = ?`,
        )
        .run(current.id);
    }
    await tx.prepare("DELETE FROM users WHERE id = ?").run(current.id);
  });

  return { id: Number(current.id), deleted: true };
}

export async function getWarehouseDepartmentId(db: AppDatabase) {
  const row = await db
    .prepare("SELECT id FROM departments WHERE is_warehouse = 1 LIMIT 1")
    .get<{ id: number }>();
  if (!row) throw new AppError(500, "库房部门未初始化");
  return Number(row.id);
}

export async function isWarehouseDepartment(
  db: AppDatabase,
  departmentId: number | null | undefined,
) {
  if (!departmentId) return false;
  const row = await db
    .prepare("SELECT is_warehouse FROM departments WHERE id = ?")
    .get<{ is_warehouse: number | string }>(departmentId);
  return Boolean(Number(row?.is_warehouse ?? 0));
}

export async function listItems(
  db: AppDatabase,
  search = "",
  departmentId: number | null = null,
) {
  const term = `%${search.trim()}%`;
  const departmentFilter = departmentId ? "AND i.department_id = ?" : "";
  const params = departmentId
    ? [term, term, term, term, term, departmentId]
    : [term, term, term, term, term];
  const rows = await db
    .prepare(
      `
      SELECT i.*, d.name AS departmentName
      FROM items i
      JOIN departments d ON d.id = i.department_id
      WHERE i.deleted_at IS NULL
        AND (? = '%%' OR i.name LIKE ? OR i.sku LIKE ? OR i.category LIKE ? OR i.unit LIKE ?)
        ${departmentFilter}
      ORDER BY d.id, i.category, i.name, i.sku, i.unit
    `,
    )
    .all<ItemRow>(...params);

  return rows.map(mapItem);
}

export async function listItemCategories(db: AppDatabase) {
  const rows = await db
    .prepare(
      `
      SELECT id, name, created_at AS createdAt, updated_at AS updatedAt
      FROM item_categories
      ORDER BY id
    `,
    )
    .all<ItemCategoryRow>();

  return rows.map((row) => ({
    id: Number(row.id),
    name: text(row.name),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));
}

export async function listSupplierOptions(db: AppDatabase) {
  return db
    .prepare(
      `
      SELECT id, name
      FROM suppliers
      ORDER BY name
    `,
    )
    .all<{ id: number; name: string }>();
}

export async function deleteItemCategory(db: AppDatabase, idValue: number) {
  const id = positiveInteger(idValue, "品种类别不存在");
  const existing = await db
    .prepare("SELECT id FROM item_categories WHERE id = ?")
    .get<{ id: number }>(id);
  if (!existing) throw new AppError(404, "品种类别不存在");

  await db.prepare("DELETE FROM item_categories WHERE id = ?").run(id);
  return { id, deleted: true };
}

export async function saveItem(
  db: AppDatabase,
  input: ItemInput,
  user: AuthUser,
) {
  const departmentId = requireUserDepartmentId(user);
  const name = requiredText(input.name, "商品名称不能为空");
  const sku = text(input.sku);
  const category = requiredText(input.category, "品种类别不能为空");
  const unit = requiredText(input.unit, "单位不能为空");
  const minStock = nonNegativeInteger(
    input.minStock ?? 0,
    "最低库存必须是非负整数",
  );
  const requiresRecycling = booleanInput(input.requiresRecycling);
  const notes = text(input.notes);
  await ensureItemCategory(db, category);

  if (input.id) {
    const current = await getItem(db, input.id);
    assertItemDepartment(current, departmentId);
    const identityChanged =
      current.name !== name ||
      current.sku !== sku ||
      current.category !== category ||
      current.unit !== unit;

    if (identityChanged && (await itemHasReferences(db, input.id))) {
      throw new AppError(
        409,
        "已有库存或流水引用的商品不能修改品种类别、商品名称、规格或单位",
      );
    }

    if (identityChanged)
      await assertItemIdentityAvailable(db, {
        id: input.id,
        departmentId,
        name,
        sku,
        category,
        unit,
      });

    await db
      .prepare(
        `
        UPDATE items
        SET name = ?, sku = ?, category = ?, unit = ?, min_stock = ?, requires_recycling = ?, notes = ?, deleted_at = NULL, updated_at = UTC_TIMESTAMP()
        WHERE id = ?
      `,
      )
      .run(
        name,
        sku,
        category,
        unit,
        minStock,
        requiresRecycling ? 1 : 0,
        notes,
        input.id,
      );
    return getItem(db, input.id);
  }

  const existing = await db
    .prepare(
      "SELECT id FROM items WHERE department_id = ? AND category = ? AND name = ? AND sku = ? AND unit = ?",
    )
    .get<{ id: number }>(departmentId, category, name, sku, unit);
  if (existing) {
    await db
      .prepare(
        `
        UPDATE items
        SET min_stock = ?, requires_recycling = ?, notes = ?, deleted_at = NULL, updated_at = UTC_TIMESTAMP()
        WHERE id = ?
      `,
      )
      .run(minStock, requiresRecycling ? 1 : 0, notes, existing.id);
    return getItem(db, existing.id);
  }

  const result = await db
    .prepare(
      `
      INSERT INTO items (department_id, name, sku, category, unit, min_stock, requires_recycling, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `,
    )
    .run(
      departmentId,
      name,
      sku,
      category,
      unit,
      minStock,
      requiresRecycling ? 1 : 0,
      notes,
    );

  return getItem(db, result.insertId);
}

export async function deleteItem(
  db: AppDatabase,
  idValue: number,
  user: AuthUser,
) {
  const id = positiveInteger(idValue, "商品不存在");
  const item = await getItem(db, id);
  assertItemDepartment(item, requireUserDepartmentId(user));

  const stock = await getTotalStock(db, id);
  const reservedStock = await getReservedStock(db, id, item.departmentId);
  if (compareDecimals(reservedStock, "0") > 0)
    throw new AppError(409, "当前商品已被待制作记录预留，无法删除");
  if (stock > 0) throw new AppError(409, "当前商品还有部门库存，无法删除");
  if (item.minStock > 0) throw new AppError(409, "最低库存不为 0，无法删除");

  await db
    .prepare(
      "UPDATE items SET deleted_at = UTC_TIMESTAMP(), updated_at = UTC_TIMESTAMP() WHERE id = ?",
    )
    .run(id);
  return { id, deleted: true, operator: user.displayName };
}

function requireUserDepartmentId(user: AuthUser) {
  if (!user.departmentId) throw new AppError(403, "当前账号未绑定部门");
  return user.departmentId;
}

function assertItemDepartment(
  item: { departmentId: number },
  departmentId: number,
) {
  if (item.departmentId !== departmentId)
    throw new AppError(403, "只能维护和使用本部门商品");
}

export async function listInventory(
  db: AppDatabase,
  departmentId: number | null = null,
) {
  const itemDepartmentFilter = departmentId ? "AND i.department_id = ?" : "";
  const movementDepartmentFilter = departmentId
    ? "AND sm.department_id = ?"
    : "";
  const params = departmentId ? [departmentId, departmentId] : [];

  const rows = await db
    .prepare(
      `
      SELECT
        i.id,
        i.name,
        i.sku,
        i.category,
        i.unit,
        i.min_stock AS minStock,
        i.requires_recycling AS requiresRecycling,
        i.notes,
        d.id AS departmentId,
        d.name AS departmentName,
        COALESCE(SUM(sm.quantity_delta), 0) AS stock,
        NULL AS inboundAveragePrice,
        CASE WHEN COALESCE(SUM(sm.quantity_delta), 0) <= i.min_stock THEN 1 ELSE 0 END AS lowStock,
        MAX(sm.created_at) AS latestMovementAt
      FROM items i
      JOIN departments d ON d.id = i.department_id
      LEFT JOIN stock_movements sm ON sm.item_id = i.id ${movementDepartmentFilter}
      WHERE i.deleted_at IS NULL ${itemDepartmentFilter}
      GROUP BY i.id, i.name, i.sku, i.category, i.unit, i.min_stock, i.requires_recycling, i.notes, d.id, d.name
      HAVING stock <> 0 OR i.min_stock > 0
      ORDER BY lowStock DESC, latestMovementAt DESC, i.category, i.name, i.sku
    `,
    )
    .all<InventoryRow>(...params);

  const fifoAveragePrices = await listFifoAveragePrices(
    db,
    rows.map((row) => Number(row.id)),
  );
  const reservedByItem = await listActiveReservationTotals(
    db,
    rows.map((row) => ({
      itemId: Number(row.id),
      departmentId: Number(row.departmentId),
    })),
  );
  return rows.map((row) => {
    const reservedStock =
      reservedByItem.get(`${Number(row.id)}:${Number(row.departmentId)}`) ?? 0;
    const stock = Number(row.stock);
    const availableStock = stock - reservedStock;
    return mapInventoryRow({
      ...row,
      reservedStock,
      availableStock,
      lowStock: availableStock <= Number(row.minStock) ? 1 : 0,
      inboundAveragePrice: fifoAveragePrices.get(Number(row.id)) ?? null,
    });
  });
}

export async function listInventoryFlow(
  db: AppDatabase,
  itemIdValue: number,
): Promise<InventoryFlow> {
  const itemId = positiveInteger(itemIdValue, "商品不存在");
  const selectedItem = await getItem(db, itemId);
  const matchingItems = await db
    .prepare(
      `
      SELECT i.*, d.name AS departmentName
      FROM items i
      JOIN departments d ON d.id = i.department_id
      WHERE i.category = ? AND i.name = ? AND i.sku = ? AND i.unit = ?
      ORDER BY d.id, i.id
    `,
    )
    .all<ItemRow>(
      selectedItem.category,
      selectedItem.name,
      selectedItem.sku,
      selectedItem.unit,
    );
  const matchingItemIds = matchingItems.map((item) => Number(item.id));
  const placeholders = matchingItemIds.map(() => "?").join(", ");
  const movementRows = await db
    .prepare(
      `
      SELECT
        sm.id,
        sm.item_id AS itemId,
        sm.transaction_id AS transactionId,
        sm.item_id AS itemId,
        i.name AS itemName,
        i.sku,
        i.category,
        i.unit,
        sm.department_id AS departmentId,
        d.name AS departmentName,
        sm.related_department_id AS relatedDepartmentId,
        rd.name AS relatedDepartmentName,
        sm.movement_type AS movementType,
        sm.flow_type AS flowType,
        sm.source_type AS sourceType,
        sm.quantity_delta AS quantityDelta,
        sm.external_order_no AS externalOrderNo,
        s.name AS supplierName,
        sm.amount,
        sm.reason,
        sm.notes,
        sm.operator_name AS operatorName,
        sm.created_at AS createdAt,
        transactions.business_type AS businessType,
        transactions.value_scope AS valueScope
      FROM stock_movements sm
      JOIN items i ON i.id = sm.item_id
      JOIN departments d ON d.id = sm.department_id
      LEFT JOIN departments rd ON rd.id = sm.related_department_id
      LEFT JOIN suppliers s ON s.id = sm.supplier_id
      LEFT JOIN inventory_transactions transactions ON transactions.id = sm.transaction_id
      WHERE sm.item_id IN (${placeholders})
      ORDER BY sm.created_at, sm.id
    `,
    )
    .all<MovementRow>(...matchingItemIds);

  const activeItems = matchingItems.filter((item) => item.deleted_at === null);
  const reservedByItem = await listActiveReservationTotals(
    db,
    activeItems.map((item) => ({
      itemId: Number(item.id),
      departmentId: Number(item.department_id),
    })),
  );
  const stockByItem = new Map<number, number>();
  for (const movement of movementRows) {
    const movementItemId = Number(movement.itemId);
    stockByItem.set(
      movementItemId,
      inventoryQuantity(
        (stockByItem.get(movementItemId) ?? 0) + Number(movement.quantityDelta),
      ),
    );
  }
  const departments = activeItems.map((item) => {
    const activeItemId = Number(item.id);
    const departmentId = Number(item.department_id);
    const stock = stockByItem.get(activeItemId) ?? 0;
    const reservedStock =
      reservedByItem.get(`${activeItemId}:${departmentId}`) ?? 0;
    return {
      itemId: activeItemId,
      departmentId,
      departmentName: item.departmentName,
      stock,
      reservedStock,
      availableStock: inventoryQuantity(stock - reservedStock),
      requiresRecycling: Boolean(Number(item.requires_recycling)),
    };
  });

  const companyStockAfter = new Map<number, number>();
  const transactionGroups = new Map<string, MovementRow[]>();
  const transactionOrder: string[] = [];
  for (const movement of movementRows) {
    const key =
      movement.transactionId === null
        ? `movement:${movement.id}`
        : `transaction:${movement.transactionId}`;
    if (!transactionGroups.has(key)) {
      transactionGroups.set(key, []);
      transactionOrder.push(key);
    }
    transactionGroups.get(key)!.push(movement);
  }
  let companyStock = 0;
  for (const key of transactionOrder) {
    const group = transactionGroups.get(key) ?? [];
    companyStock = inventoryQuantity(
      companyStock +
        group.reduce(
          (sum, movement) => sum + Number(movement.quantityDelta),
          0,
        ),
    );
    for (const movement of group)
      companyStockAfter.set(Number(movement.id), companyStock);
  }

  const transactionTotals = inventoryTransactionTotals(movementRows);
  const recyclingValues = new Set(
    departments.map((department) => department.requiresRecycling),
  );
  const totalStock = inventoryQuantity(
    movementRows.reduce(
      (sum, movement) => sum + Number(movement.quantityDelta),
      0,
    ),
  );
  const totalReservedStock = inventoryQuantity(
    departments.reduce((sum, department) => sum + department.reservedStock, 0),
  );

  return {
    item: {
      category: selectedItem.category,
      name: selectedItem.name,
      sku: selectedItem.sku,
      unit: selectedItem.unit,
    },
    totalStock,
    totalReservedStock,
    totalAvailableStock: inventoryQuantity(totalStock - totalReservedStock),
    recyclingStatus:
      recyclingValues.size > 1
        ? "mixed"
        : recyclingValues.has(true)
          ? "required"
          : "none",
    departments,
    movements: movementRows
      .map((movement) => ({
        ...mapMovement(
          movement,
          movement.transactionId === null
            ? null
            : (transactionTotals.get(Number(movement.transactionId)) ?? null),
        ),
        companyStockAfter:
          companyStockAfter.get(Number(movement.id)) ?? totalStock,
      }))
      .reverse(),
  };
}

async function listActiveReservationTotals(
  db: AppDatabase,
  scopes: Array<{ itemId: number; departmentId: number }>,
) {
  const itemIds = [...new Set(scopes.map((scope) => scope.itemId))];
  const totals = new Map<string, number>();
  if (!itemIds.length) return totals;
  const rows = await db
    .prepare(
      `
      SELECT item_id AS itemId, department_id AS departmentId, SUM(quantity) AS quantity
      FROM inventory_reservations
      WHERE status = 'active' AND item_id IN (${itemIds.map(() => "?").join(", ")})
      GROUP BY item_id, department_id
    `,
    )
    .all<{
      itemId: number | string;
      departmentId: number | string;
      quantity: number | string;
    }>(...itemIds);
  for (const row of rows)
    totals.set(
      `${Number(row.itemId)}:${Number(row.departmentId)}`,
      Number(row.quantity),
    );
  return totals;
}

async function listFifoAveragePrices(db: AppDatabase, itemIds: number[]) {
  const uniqueItemIds = [
    ...new Set(itemIds.filter((id) => Number.isInteger(id) && id > 0)),
  ];
  const averagePrices = new Map<number, number | null>();
  if (!uniqueItemIds.length) return averagePrices;

  const layersByItem = await listFifoCostLayers(db, uniqueItemIds);
  for (const itemId of uniqueItemIds) {
    const layers = layersByItem.get(itemId) ?? [];
    let remainingQuantityWithAmount = 0;
    let remainingAmount = 0;
    for (const layer of layers) {
      const layerQuantity = decimalToNumber(layer.quantity);
      if (layer.amount === null || layerQuantity <= 0) continue;
      remainingQuantityWithAmount += layerQuantity;
      remainingAmount += layer.amount;
    }
    averagePrices.set(
      itemId,
      remainingQuantityWithAmount > 0
        ? Math.round((remainingAmount / remainingQuantityWithAmount) * 100) /
            100
        : null,
    );
  }
  return averagePrices;
}

async function listFifoCostLayers(db: AppDatabase, itemIds: number[]) {
  const uniqueItemIds = [
    ...new Set(itemIds.filter((id) => Number.isInteger(id) && id > 0)),
  ];
  const layersByItem = new Map<number, FifoCostLayer[]>();
  if (!uniqueItemIds.length) return layersByItem;

  const placeholders = uniqueItemIds.map(() => "?").join(", ");
  const movements = await db
    .prepare(
      `
      SELECT id, item_id AS itemId, quantity_delta AS quantityDelta, supplier_id AS supplierId, amount
      FROM stock_movements
      WHERE item_id IN (${placeholders})
      ORDER BY item_id, created_at, id
    `,
    )
    .all<InventoryCostMovementRow>(...uniqueItemIds);

  for (const movement of movements) {
    const itemId = Number(movement.itemId);
    const quantityDelta = canonicalDecimal(movement.quantityDelta);
    if (
      !Number.isFinite(itemId) ||
      quantityDelta === null ||
      compareDecimals(quantityDelta, "0") === 0
    )
      continue;

    const layers = layersByItem.get(itemId) ?? [];
    layersByItem.set(itemId, layers);

    if (compareDecimals(quantityDelta, "0") > 0) {
      const amount = movement.amount === null ? null : Number(movement.amount);
      layers.push({
        quantity: quantityDelta,
        amount: amount === null || !Number.isFinite(amount) ? null : amount,
        supplierId:
          movement.supplierId === null ? null : Number(movement.supplierId),
      });
      continue;
    }

    consumeFifoCostLayers(layers, subtractDecimals("0", quantityDelta));
  }
  return layersByItem;
}

function consumeFifoCostLayers(
  layers: FifoCostLayer[],
  quantityToConsume: string,
) {
  let remainingQuantity = quantityToConsume;
  while (compareDecimals(remainingQuantity, "0") > 0 && layers.length) {
    const layer = layers[0];
    const consumedQuantity =
      compareDecimals(layer.quantity, remainingQuantity) <= 0
        ? layer.quantity
        : remainingQuantity;
    if (layer.amount !== null)
      layer.amount -=
        (layer.amount / decimalToNumber(layer.quantity)) *
        decimalToNumber(consumedQuantity);
    layer.quantity = subtractDecimals(layer.quantity, consumedQuantity);
    remainingQuantity = subtractDecimals(remainingQuantity, consumedQuantity);
    if (compareDecimals(layer.quantity, "0") <= 0) layers.shift();
  }
}

async function allocateFifoTransferCostLayers(
  db: AppDatabase,
  itemId: number,
  quantity: number,
) {
  const layers = (await listFifoCostLayers(db, [itemId])).get(itemId) ?? [];
  const allocations: FifoCostLayer[] = [];
  let remainingQuantity = requiredDecimal(quantity, "出库数量无效");

  while (compareDecimals(remainingQuantity, "0") > 0 && layers.length) {
    const layer = layers[0];
    const allocatedQuantity =
      compareDecimals(layer.quantity, remainingQuantity) <= 0
        ? layer.quantity
        : remainingQuantity;
    const allocatedAmount =
      layer.amount === null
        ? null
        : (layer.amount / decimalToNumber(layer.quantity)) *
          decimalToNumber(allocatedQuantity);
    allocations.push({
      quantity: allocatedQuantity,
      amount: allocatedAmount,
      supplierId: layer.supplierId,
    });
    if (layer.amount !== null && allocatedAmount !== null)
      layer.amount -= allocatedAmount;
    layer.quantity = subtractDecimals(layer.quantity, allocatedQuantity);
    remainingQuantity = subtractDecimals(remainingQuantity, allocatedQuantity);
    if (compareDecimals(layer.quantity, "0") <= 0) layers.shift();
  }

  if (compareDecimals(remainingQuantity, "0") > 0)
    allocations.push({
      quantity: remainingQuantity,
      amount: null,
      supplierId: null,
    });
  return allocations;
}

function totalFifoCost(layers: Array<Pick<FifoCostLayer, "amount">>) {
  if (layers.some((layer) => layer.amount === null)) return null;
  return layers.reduce((sum, layer) => sum + Number(layer.amount), 0);
}

export async function listUsagePeople(db: AppDatabase, search = "") {
  const term = `%${search.trim()}%`;
  const rows = await db
    .prepare(
      `
      SELECT *
      FROM usage_people
      WHERE ? = '%%' OR name LIKE ?
      ORDER BY name
    `,
    )
    .all<UsagePersonRow>(term, term);

  return rows.map(mapUsagePerson);
}

export async function listRecyclingRecords(
  db: AppDatabase,
  includeRecovered = false,
) {
  const orderBy = includeRecovered
    ? `
      ORDER BY
        (rr.recovered_at IS NULL) ASC,
        CASE WHEN rr.recovered_at IS NOT NULL THEN rr.recovered_at END DESC,
        CASE WHEN rr.recovered_at IS NOT NULL THEN COALESCE(rr.recovery_recorded_at, rr.updated_at, rr.recovered_at) END DESC,
        CASE WHEN rr.recovered_at IS NULL THEN rr.outbound_at END DESC,
        rr.id DESC
    `
    : "ORDER BY rr.outbound_at DESC, rr.id DESC";
  const rows = await db
    .prepare(
      `
      SELECT
        rr.id,
        rr.item_id AS itemId,
        rr.movement_id AS movementId,
        i.name AS itemName,
        i.sku,
        i.category,
        i.unit,
        rr.usage_person_name AS usagePersonName,
        rr.quantity,
        sm.notes AS outboundNotes,
        rr.outbound_at AS outboundAt,
        rr.recovered_at AS recoveredAt,
        rr.recovery_operator_name AS recoveryOperatorName,
        rr.created_at AS createdAt,
        rr.updated_at AS updatedAt
      FROM recycling_records rr
      JOIN items i ON i.id = rr.item_id
      JOIN stock_movements sm ON sm.id = rr.movement_id
      WHERE ${includeRecovered ? "1 = 1" : "rr.recovered_at IS NULL"}
      ${orderBy}
    `,
    )
    .all<RecyclingRecordRow>();

  return rows.map(mapRecyclingRecord);
}

export async function recoverRecyclingRecord(
  db: AppDatabase,
  idValue: number,
  input: RecoverRecyclingRecordInput,
  operatorNameValue = "",
) {
  const id = positiveInteger(idValue, "待回收记录不存在");
  const operatorName = text(operatorNameValue);
  const recoveredAt =
    normalizeMovementDate(input.recoveredAt, "回收时间") ?? formatBeijingDate();
  const recoveredDateTime = beijingDateToUtcDateTime(recoveredAt);

  return withTransaction(db, async (tx) => {
    const record = await getRecyclingRecordForUpdate(tx, id);
    if (!record) throw new AppError(404, "待回收记录不存在");
    if (record.recoveredAt) throw new AppError(400, "该记录已回收");

    const recoveredQuantity = positiveQuantityDecimal(
      (input as { quantity?: unknown }).quantity,
      "回收数量必须大于 0",
    );
    const pendingQuantity = requiredDecimal(record.quantity, "待回收数量无效");
    if (compareDecimals(recoveredQuantity, pendingQuantity) > 0)
      throw new AppError(400, "回收数量不能超过待回收数量");

    return applyRecyclingRecovery(
      tx,
      record,
      recoveredDateTime,
      operatorName,
      recoveredQuantity,
    );
  });
}

export async function recoverRecyclingRecordGroup(
  db: AppDatabase,
  input: RecoverRecyclingRecordGroupInput,
  operatorNameValue = "",
) {
  const recordIds = uniquePositiveIntegers(input.recordIds, "请选择待回收记录");
  const operatorName = text(operatorNameValue);
  const recoveredAt =
    normalizeMovementDate(input.recoveredAt, "回收时间") ?? formatBeijingDate();
  const recoveredDateTime = beijingDateToUtcDateTime(recoveredAt);

  return withTransaction(db, async (tx) => {
    const records = await getRecyclingRecordsForUpdate(tx, recordIds);
    if (records.length !== recordIds.length)
      throw new AppError(404, "待回收记录不存在");
    if (records.some((record) => record.recoveredAt))
      throw new AppError(400, "该记录已回收");
    assertSameRecyclingGroup(records);

    let remainingQuantity = positiveQuantityDecimal(
      (input as { quantity?: unknown }).quantity,
      "回收数量必须大于 0",
    );
    const pendingQuantity = addDecimals(
      records.map((record) =>
        requiredDecimal(record.quantity, "待回收数量无效"),
      ),
    );
    if (compareDecimals(remainingQuantity, pendingQuantity) > 0)
      throw new AppError(400, "回收数量不能超过待回收数量");

    const recovered: Array<Awaited<ReturnType<typeof getRecyclingRecord>>> = [];
    for (const record of records) {
      if (compareDecimals(remainingQuantity, "0") <= 0) break;
      const recordQuantity = requiredDecimal(record.quantity, "待回收数量无效");
      const recoveredQuantity =
        compareDecimals(recordQuantity, remainingQuantity) <= 0
          ? recordQuantity
          : remainingQuantity;
      recovered.push(
        await applyRecyclingRecovery(
          tx,
          record,
          recoveredDateTime,
          operatorName,
          recoveredQuantity,
        ),
      );
      remainingQuantity = subtractDecimals(
        remainingQuantity,
        recoveredQuantity,
      );
    }

    return { recovered };
  });
}

export async function createManualInbound(
  db: AppDatabase,
  input: ManualInboundInput,
  user: AuthUser,
) {
  return createDirectInbound(
    db,
    input,
    { sourceType: "purchase", reason: "采购入库" },
    user,
  );
}

async function createDirectInbound(
  db: AppDatabase,
  input: ManualInboundInput,
  options: { sourceType: "purchase"; reason: string },
  user: AuthUser,
) {
  const category = requiredText(input.category, "品种类别不能为空");
  const unit = requiredText(input.unit, "单位不能为空");
  const quantity = positiveInteger(input.quantity, "入库数量必须大于 0");
  const supplierName = requiredText(input.supplierName, "供应商不能为空");
  const totalAmount = requiredAmount(input.totalAmount);
  const purchasedAt =
    normalizeMovementDate(input.purchasedAt, "购买日期") ?? formatBeijingDate();
  const warehouseDepartmentId = await getWarehouseDepartmentId(db);

  return withTransaction(db, async (tx) => {
    await lockDepartment(tx, warehouseDepartmentId);
    const movementId = await insertDirectInboundInTransaction(
      tx,
      {
        ...input,
        category,
        unit,
        supplierName,
        quantity,
        totalAmount,
        purchasedAt,
      },
      options,
      user,
      warehouseDepartmentId,
    );
    await insertPurchaseInboundAudit(
      tx,
      movementId,
      "create",
      null,
      await getPurchaseInboundSnapshot(tx, movementId),
      "",
      user,
    );
    return getMovement(tx, movementId);
  });
}

async function insertDirectInboundInTransaction(
  tx: AppDatabase,
  input: ManualInboundInput,
  options: {
    sourceType: "purchase";
    reason: string;
    sourceQuantity?: string;
    sourceAmount?: string;
  },
  user: AuthUser,
  warehouseDepartmentId: number,
) {
  const category = requiredText(input.category, "品种类别不能为空");
  const unit = requiredText(input.unit, "单位不能为空");
  const quantity = options.sourceQuantity
    ? importDecimal(options.sourceQuantity, "入库数量必须大于 0", true)
    : positiveInteger(input.quantity, "入库数量必须大于 0");
  const supplierName = requiredText(input.supplierName, "供应商不能为空");
  const totalAmount = options.sourceAmount
    ? importDecimal(options.sourceAmount, "金额不能为负数", false)
    : requiredAmount(input.totalAmount);
  const purchasedAt =
    normalizeMovementDate(input.purchasedAt, "购买日期") ?? formatBeijingDate();
  const createdAt = beijingDateToUtcDateTime(purchasedAt);
  const itemId = await resolveItemId(
    tx,
    {
      id: input.itemId,
      name: input.itemName,
      sku: input.sku,
      category,
      unit,
      requiresRecycling: input.requiresRecycling,
    },
    warehouseDepartmentId,
  );
  const supplierId = await getOrCreateSupplier(
    tx,
    supplierName,
    options.sourceType,
  );
  const transactionId = await createInventoryTransaction(tx, {
    businessType: "purchase",
    valueScope: "external_in",
    occurredAt: createdAt,
    notes: text(input.notes),
    user,
  });
  const rawText = directInboundRawText(input.unitPrice);
  const movementId = await runExactDecimalInsert(
    tx,
    `
      INSERT INTO stock_movements (
        transaction_id, department_id, item_id, supplier_id, movement_type, flow_type, source_type, quantity_delta, amount, reason, notes, operator_user_id, operator_name, raw_text, created_at
      )
      VALUES (
        ?, ?, ?, ?, 'inbound', ?, ?,
        CAST(CAST(? AS CHAR) AS DECIMAL(42,30)),
        CAST(CAST(? AS CHAR) AS DECIMAL(42,30)),
        ?, ?, ?, ?, ?, ?
      )
    `,
    [
      transactionId,
      warehouseDepartmentId,
      itemId,
      supplierId,
      "manual_inbound",
      options.sourceType,
      quantity,
      totalAmount,
      options.reason,
      text(input.notes),
      user.id,
      user.displayName,
      rawText,
      createdAt,
    ],
  );
  return movementId;
}

export async function updatePurchaseInbound(
  db: AppDatabase,
  movementIdValue: number,
  input: PurchaseInboundUpdateInput,
  user: AuthUser,
): Promise<PurchaseInboundSnapshot> {
  const movementId = positiveInteger(movementIdValue, "采购入库记录编号不正确");
  const category = requiredText(input.category, "品种类别不能为空");
  const unit = requiredText(input.unit, "单位不能为空");
  const quantity = positiveQuantityDecimal(
    input.quantity,
    "入库数量必须大于 0，且最多支持 3 位小数",
  );
  const supplierName = requiredText(input.supplierName, "供应商不能为空");
  const totalAmount = importDecimal(
    String(input.totalAmount),
    "金额不能为负数",
    false,
  );
  const unitPrice =
    input.unitPrice === undefined
      ? null
      : importDecimal(String(input.unitPrice), "单价不能为负数", false);
  const purchasedAt =
    normalizeMovementDate(input.purchasedAt, "购买日期") ?? formatBeijingDate();
  const createdAt = beijingDateToUtcDateTime(purchasedAt);
  const changeReason = requiredText(input.changeReason, "修改原因不能为空");
  if (changeReason.length > 1000)
    throw new AppError(400, "修改原因不能超过 1000 个字符");
  const warehouseDepartmentId = await getWarehouseDepartmentId(db);

  return withTransaction(db, async (tx) => {
    await lockDepartment(tx, warehouseDepartmentId);
    const target = await lockPurchaseInboundTarget(tx, movementId);
    if (Number(target.departmentId) !== warehouseDepartmentId)
      throw new AppError(403, "只能修改库房的采购入库记录");
    if (!Number(target.withinEditWindow))
      throw new AppError(409, "该入库记录已超过 7 天，不能修改");

    const originalItemId = Number(target.itemId);
    await lockStockItem(tx, originalItemId, warehouseDepartmentId);
    assertPurchaseInboundUnused(
      await getPurchaseInboundUsageStatus(
        tx,
        warehouseDepartmentId,
        originalItemId,
        movementId,
      ),
    );
    const before = mapPurchaseInboundSnapshot(target);

    const itemId = await resolveItemId(
      tx,
      {
        id: input.itemId,
        name: input.itemName,
        sku: input.sku,
        category,
        unit,
        requiresRecycling: input.requiresRecycling,
      },
      warehouseDepartmentId,
    );
    const proposedUsageStatus = await getPurchaseInboundUsageStatus(
      tx,
      warehouseDepartmentId,
      itemId,
      movementId,
      { quantityDelta: quantity, createdAt },
    );
    if (proposedUsageStatus !== "unused")
      throw new AppError(
        409,
        "修改后的商品、数量或购买日期会落入已有领用或预留，不能保存",
      );

    const supplierId = await getOrCreateSupplier(tx, supplierName, "purchase");
    await tx.exec(
      `
        UPDATE stock_movements
        SET item_id = ?, supplier_id = ?,
            quantity_delta = CAST(CAST(? AS CHAR) AS DECIMAL(42,30)),
            amount = CAST(CAST(? AS CHAR) AS DECIMAL(42,30)),
            notes = ?, raw_text = ?, created_at = ?
        WHERE id = ?
      `,
      [
        itemId,
        supplierId,
        quantity,
        totalAmount,
        text(input.notes),
        directInboundRawText(unitPrice),
        createdAt,
        movementId,
      ],
    );
    if (target.transactionId !== null) {
      await tx
        .prepare(
          `
          UPDATE inventory_transactions
          SET occurred_at = ?, notes = ?
          WHERE id = ?
        `,
        )
        .run(createdAt, text(input.notes), Number(target.transactionId));
    }

    const importRow = await tx
      .prepare(
        "SELECT batch_id AS batchId FROM purchase_import_rows WHERE movement_id = ?",
      )
      .get<{ batchId: number | string }>(movementId);
    if (importRow) {
      await tx
        .prepare(
          `
          UPDATE purchase_import_rows
          SET source_quantity = ?, source_unit_price = ?, source_total_amount = ?
          WHERE movement_id = ?
        `,
        )
        .run(quantity, unitPrice, totalAmount, movementId);
      await refreshPurchaseImportBatchTotals(tx, Number(importRow.batchId));
    }

    const after = await getPurchaseInboundSnapshot(tx, movementId);
    await insertPurchaseInboundAudit(
      tx,
      movementId,
      "update",
      before,
      after,
      changeReason,
      user,
    );
    return after;
  });
}

export async function listPurchaseInboundHistory(
  db: AppDatabase,
  movementIdValue: number,
  departmentId: number,
): Promise<PurchaseInboundAudit[]> {
  const movementId = positiveInteger(movementIdValue, "采购入库记录编号不正确");
  const target = await getPurchaseInboundTarget(db, movementId);
  if (Number(target.departmentId) !== departmentId)
    throw new AppError(403, "只能查看本部门的采购入库修改记录");
  const rows = await db
    .prepare(
      `
      SELECT
        pia.id,
        pia.movement_id AS movementId,
        pia.action,
        pia.before_json AS beforeJson,
        pia.after_json AS afterJson,
        pia.change_reason AS changeReason,
        pia.changed_by_name AS changedByName,
        pia.changed_at AS changedAt
      FROM purchase_inbound_audits pia
      WHERE pia.movement_id = ?
      ORDER BY pia.changed_at DESC, pia.id DESC
    `,
    )
    .all<PurchaseInboundAuditRow>(movementId);
  return rows.map(mapPurchaseInboundAudit);
}

async function lockPurchaseInboundTarget(db: AppDatabase, movementId: number) {
  const locked = await db
    .prepare(
      `
      SELECT id
      FROM stock_movements
      WHERE id = ?
        AND movement_type = 'inbound'
        AND flow_type = 'manual_inbound'
        AND source_type = 'purchase'
      FOR UPDATE
    `,
    )
    .get<{ id: number }>(movementId);
  if (!locked) throw new AppError(404, "采购入库记录不存在");
  return getPurchaseInboundTarget(db, movementId);
}

async function getPurchaseInboundTarget(
  db: AppDatabase,
  movementId: number,
): Promise<PurchaseInboundTargetRow> {
  const row = await db
    .prepare(
      `
      SELECT
        sm.id,
        sm.item_id AS itemId,
        sm.transaction_id AS transactionId,
        sm.department_id AS departmentId,
        COALESCE(pib.created_at, transactions.created_at, sm.created_at) AS registeredAt,
        CASE
          WHEN COALESCE(pib.created_at, transactions.created_at, sm.created_at) >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 168 HOUR)
          THEN 1 ELSE 0
        END AS withinEditWindow,
        sm.operator_name AS operatorName,
        sm.created_at AS purchasedAt,
        i.category,
        i.name AS itemName,
        i.sku,
        i.unit,
        i.requires_recycling AS requiresRecycling,
        sm.quantity_delta AS quantity,
        sm.amount,
        sm.raw_text AS rawText,
        pir.source_quantity AS sourceQuantity,
        pir.source_unit_price AS sourceUnitPrice,
        pir.source_total_amount AS sourceAmount,
        s.name AS supplierName,
        sm.notes,
        pir.batch_id AS batchId,
        pir.source_row_number AS sourceRowNumber,
        pib.original_filename AS originalFilename,
        pib.sheet_name AS sheetName,
        pib.row_count AS batchRowCount,
        pib.total_quantity AS batchTotalQuantity,
        pib.total_amount AS batchTotalAmount
      FROM stock_movements sm
      JOIN items i ON i.id = sm.item_id
      LEFT JOIN suppliers s ON s.id = sm.supplier_id
      LEFT JOIN inventory_transactions transactions ON transactions.id = sm.transaction_id
      LEFT JOIN purchase_import_rows pir ON pir.movement_id = sm.id
      LEFT JOIN purchase_import_batches pib ON pib.id = pir.batch_id
      WHERE sm.id = ?
        AND sm.movement_type = 'inbound'
        AND sm.flow_type = 'manual_inbound'
        AND sm.source_type = 'purchase'
    `,
    )
    .get<PurchaseInboundTargetRow>(movementId);
  if (!row) throw new AppError(404, "采购入库记录不存在");
  return row;
}

async function getPurchaseInboundSnapshot(db: AppDatabase, movementId: number) {
  return mapPurchaseInboundSnapshot(
    await getPurchaseInboundTarget(db, movementId),
  );
}

function mapPurchaseInboundSnapshot(
  row: DepartmentRecentInboundRow,
): PurchaseInboundSnapshot {
  const quantity = Number(row.sourceQuantity ?? row.quantity);
  const amountValue = row.sourceAmount ?? row.amount;
  const amount = amountValue === null ? null : Number(amountValue);
  const rawUnitPrice = directInboundUnitPrice(row.rawText);
  const unitPriceValue =
    row.sourceUnitPrice === null
      ? (rawUnitPrice ?? movementUnitPrice(amount, quantity))
      : Number(row.sourceUnitPrice);
  return {
    id: Number(row.id),
    itemId: Number(row.itemId),
    purchasedAt: utcToBeijing(row.purchasedAt) ?? row.purchasedAt,
    category: row.category,
    itemName: row.itemName,
    sku: row.sku,
    unit: row.unit,
    requiresRecycling: Boolean(Number(row.requiresRecycling)),
    quantity,
    unitPrice: unitPriceValue,
    amount: amount !== null && Number.isFinite(amount) ? amount : null,
    supplierName: text(row.supplierName) || null,
    notes: row.notes,
  };
}

async function getPurchaseInboundUsageStatus(
  db: AppDatabase,
  departmentId: number,
  itemId: number,
  movementId: number,
  override?: { quantityDelta: string; createdAt: string },
) {
  const movements = await db
    .prepare(
      `
      SELECT id, item_id AS itemId, quantity_delta AS quantityDelta, created_at AS createdAt
      FROM stock_movements
      WHERE item_id = ?
      ORDER BY created_at, id
    `,
    )
    .all<PurchaseInboundUsageMovementRow>(itemId);
  if (override) {
    const existingIndex = movements.findIndex(
      (movement) => Number(movement.id) === movementId,
    );
    const proposed = {
      id: movementId,
      itemId,
      quantityDelta: override.quantityDelta,
      createdAt: override.createdAt,
    };
    if (existingIndex >= 0) movements[existingIndex] = proposed;
    else movements.push(proposed);
  }
  const reservation = await getReservedStock(db, itemId, departmentId);
  return (
    calculatePurchaseInboundUsageStatuses(
      movements,
      new Map([[itemId, reservation]]),
      new Set([movementId]),
    ).get(movementId) ?? "consumed"
  );
}

function assertPurchaseInboundUnused(status: PurchaseInboundUsageStatus) {
  if (status === "consumed")
    throw new AppError(409, "本笔入库已有数量被后续领用，不能修改");
  if (status === "reserved")
    throw new AppError(409, "本笔入库已有数量被待制作单预留，不能修改");
}

async function refreshPurchaseImportBatchTotals(
  db: AppDatabase,
  batchId: number,
) {
  await db
    .prepare(
      `
      UPDATE purchase_import_batches pib
      SET
        total_quantity = (
          SELECT COALESCE(SUM(sm.quantity_delta), 0)
          FROM purchase_import_rows pir
          JOIN stock_movements sm ON sm.id = pir.movement_id
          WHERE pir.batch_id = pib.id
        ),
        total_amount = (
          SELECT COALESCE(SUM(sm.amount), 0)
          FROM purchase_import_rows pir
          JOIN stock_movements sm ON sm.id = pir.movement_id
          WHERE pir.batch_id = pib.id
        )
      WHERE pib.id = ?
    `,
    )
    .run(batchId);
}

async function insertPurchaseInboundAudit(
  db: AppDatabase,
  movementId: number,
  action: "create" | "update",
  before: PurchaseInboundSnapshot | null,
  after: PurchaseInboundSnapshot,
  changeReason: string,
  user: AuthUser,
) {
  await db
    .prepare(
      `
      INSERT INTO purchase_inbound_audits (
        movement_id, action, before_json, after_json, change_reason,
        changed_by_user_id, changed_by_name
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `,
    )
    .run(
      movementId,
      action,
      before === null ? null : JSON.stringify(before),
      JSON.stringify(after),
      changeReason,
      user.id,
      user.displayName,
    );
}

function mapPurchaseInboundAudit(
  row: PurchaseInboundAuditRow,
): PurchaseInboundAudit {
  return {
    id: Number(row.id),
    movementId: Number(row.movementId),
    action: row.action,
    before:
      row.beforeJson === null
        ? null
        : parsePurchaseInboundSnapshot(row.beforeJson),
    after: parsePurchaseInboundSnapshot(row.afterJson),
    changeReason: row.changeReason,
    changedByName: row.changedByName,
    changedAt: utcToBeijing(row.changedAt) ?? row.changedAt,
  };
}

function parsePurchaseInboundSnapshot(value: string): PurchaseInboundSnapshot {
  const parsed = JSON.parse(value) as Record<string, unknown>;
  const unitPrice = parsed.unitPrice;
  const amount = parsed.amount;
  return {
    id: Number(parsed.id),
    itemId: Number(parsed.itemId),
    purchasedAt: String(parsed.purchasedAt ?? ""),
    category: String(parsed.category ?? ""),
    itemName: String(parsed.itemName ?? ""),
    sku: String(parsed.sku ?? ""),
    unit: String(parsed.unit ?? ""),
    requiresRecycling: Boolean(Number(parsed.requiresRecycling)),
    quantity: Number(parsed.quantity),
    unitPrice:
      unitPrice === null || unitPrice === undefined ? null : Number(unitPrice),
    amount: amount === null || amount === undefined ? null : Number(amount),
    supplierName:
      parsed.supplierName === null || parsed.supplierName === undefined
        ? null
        : String(parsed.supplierName),
    notes: String(parsed.notes ?? ""),
  };
}

export async function commitPurchaseImportSheet(
  db: AppDatabase,
  input: {
    fingerprint: string;
    originalFilename: string;
    sheetName: string;
    rows: PurchaseImportRow[];
  },
  user: AuthUser,
): Promise<PurchaseSheetCommitResult> {
  if (!/^[a-f0-9]{64}$/.test(input.fingerprint))
    throw new AppError(400, "导入指纹不正确，请重新预览文件");
  if (!input.rows.length) throw new AppError(400, "工作表没有可导入的数据");

  const calculationQuantities = input.rows.map((row) =>
    importDecimal(
      row.sourceQuantity ?? String(row.quantity),
      "入库数量必须大于 0",
      true,
    ),
  );
  const calculationAmounts = input.rows.map((row) =>
    importDecimal(
      row.sourceTotalAmount ?? String(row.totalAmount),
      "金额不能为负数",
      false,
    ),
  );
  const totalQuantityValue = addDecimals(calculationQuantities);
  const totalAmountValue = addDecimals(calculationAmounts);
  const totalQuantity = decimalToNumber(totalQuantityValue);
  const totalAmount = decimalToNumber(totalAmountValue);
  const warehouseDepartmentId = await getWarehouseDepartmentId(db);

  try {
    return await withTransaction(db, async (tx) => {
      await lockDepartment(tx, warehouseDepartmentId);
      const batchId = await runExactDecimalInsert(
        tx,
        `
          INSERT INTO purchase_import_batches (
            fingerprint, original_filename, sheet_name, row_count,
            total_quantity, total_amount, operator_user_id, operator_name
          )
          VALUES (
            ?, ?, ?, ?,
            CAST(CAST(? AS CHAR) AS DECIMAL(46,30)),
            CAST(CAST(? AS CHAR) AS DECIMAL(46,30)),
            ?, ?
          )
        `,
        [
          input.fingerprint,
          input.originalFilename,
          input.sheetName,
          input.rows.length,
          totalQuantityValue,
          totalAmountValue,
          user.id,
          user.displayName,
        ],
      );

      for (const row of input.rows) {
        const sourceQuantity =
          canonicalDecimal(row.sourceQuantity ?? String(row.quantity)) ??
          String(row.quantity);
        const sourceUnitPrice =
          canonicalDecimal(row.sourceUnitPrice ?? String(row.unitPrice)) ??
          String(row.unitPrice);
        const sourceTotalAmount =
          canonicalDecimal(row.sourceTotalAmount ?? String(row.totalAmount)) ??
          String(row.totalAmount);
        const movementId = await insertDirectInboundInTransaction(
          tx,
          {
            itemName: row.itemName,
            sku: row.sku,
            category: row.category,
            unit: row.unit,
            quantity: row.quantity,
            unitPrice: row.unitPrice,
            supplierName: row.supplierName,
            totalAmount: row.totalAmount,
            purchasedAt: row.purchasedAt,
            requiresRecycling: row.requiresRecycling,
            notes: row.notes,
          },
          {
            sourceType: "purchase",
            reason: "采购入库",
            sourceQuantity,
            sourceAmount: sourceTotalAmount,
          },
          user,
          warehouseDepartmentId,
        );
        await tx
          .prepare(
            `
            INSERT INTO purchase_import_rows (
              batch_id, source_row_number, movement_id,
              source_quantity, source_unit_price, source_total_amount
            )
            VALUES (?, ?, ?, ?, ?, ?)
          `,
          )
          .run(
            batchId,
            row.rowNumber,
            movementId,
            sourceQuantity,
            sourceUnitPrice,
            sourceTotalAmount,
          );
        await insertPurchaseInboundAudit(
          tx,
          movementId,
          "create",
          null,
          await getPurchaseInboundSnapshot(tx, movementId),
          "",
          user,
        );
      }

      return {
        batchId,
        sheetName: input.sheetName,
        importedRows: input.rows.length,
        totalQuantity,
        totalAmount,
        importedAt: formatBeijingDateTime(),
      };
    });
  } catch (error) {
    if (isDuplicateEntryError(error))
      throw new AppError(409, "该工作表内容已经导入，请重新预览文件");
    throw error;
  }
}

function isDuplicateEntryError(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ER_DUP_ENTRY"
  );
}

export async function createOutbound(
  db: AppDatabase,
  input: OutboundInput,
  user: AuthUser,
) {
  const sourceDepartmentId = user.departmentId;
  if (!sourceDepartmentId) throw new AppError(403, "当前账号未绑定部门");
  const itemId = positiveInteger(input.itemId, "请选择要出库的商品");
  const item = await getItem(db, itemId);
  assertItemDepartment(item, sourceDepartmentId);
  return withTransaction(db, async (tx) => {
    await lockDepartment(tx, sourceDepartmentId);
    return createOutboundWithinTransaction(tx, input, user, item);
  });
}

export async function createBatchOutbound(
  db: AppDatabase,
  input: BatchOutboundInput,
  user: AuthUser,
) {
  const sourceDepartmentId = user.departmentId;
  if (!sourceDepartmentId) throw new AppError(403, "当前账号未绑定部门");
  if (!input.items.length) throw new AppError(400, "请至少选择一件商品");

  const preparedItems = input.items.map((item, index) => ({
    index,
    itemId: positiveInteger(item.itemId, "请选择要出库的商品"),
    quantity: positiveQuantity(item.quantity, "出库数量必须大于 0"),
  }));
  if (
    new Set(preparedItems.map((item) => item.itemId)).size !==
    preparedItems.length
  ) {
    throw new AppError(400, "批量出库商品不能重复");
  }

  const itemsById = new Map<number, Awaited<ReturnType<typeof getItem>>>();
  for (const preparedItem of preparedItems) {
    const item = await getItem(db, preparedItem.itemId);
    assertItemDepartment(item, sourceDepartmentId);
    itemsById.set(preparedItem.itemId, item);
  }

  const commonInput: Omit<OutboundInput, "itemId" | "quantity"> = {
    outboundAt: input.outboundAt,
    usagePersonName: input.usagePersonName,
    notes: input.notes,
    mode: input.mode,
    toDepartmentId: input.toDepartmentId,
  };

  return withTransaction(db, async (tx) => {
    await lockDepartment(tx, sourceDepartmentId);
    const movements: Movement[] = new Array(preparedItems.length);
    const lockOrderedItems = [...preparedItems].sort(
      (left, right) => left.itemId - right.itemId,
    );
    for (const item of lockOrderedItems) {
      movements[item.index] = await createOutboundWithinTransaction(
        tx,
        { ...commonInput, itemId: item.itemId, quantity: item.quantity },
        user,
        itemsById.get(item.itemId)!,
      );
    }
    return movements;
  });
}

async function createOutboundWithinTransaction(
  tx: AppDatabase,
  input: OutboundInput,
  user: AuthUser,
  item: Awaited<ReturnType<typeof getItem>>,
) {
  const sourceDepartmentId = user.departmentId;
  if (!sourceDepartmentId) throw new AppError(403, "当前账号未绑定部门");

  const itemId = positiveInteger(input.itemId, "请选择要出库的商品");
  const quantity = positiveQuantity(input.quantity, "出库数量必须大于 0");
  const outboundAt =
    normalizeMovementDate(input.outboundAt, "出库日期") ?? formatBeijingDate();
  const createdAt = beijingDateToUtcDateTime(outboundAt);
  const mode = input.mode === "transfer" ? "transfer" : "consume";
  await lockStockItem(tx, itemId, sourceDepartmentId);
  assertItemDepartment(item, sourceDepartmentId);
  const notes = text(input.notes);
  const currentStock = await getAvailableStock(tx, itemId, sourceDepartmentId);
  if (
    compareDecimals(currentStock, requiredDecimal(quantity, "出库数量无效")) < 0
  )
    throw new AppError(409, `库存不足，当前库存 ${currentStock}`);

  if (mode === "transfer") {
    const targetDepartmentId = positiveInteger(
      input.toDepartmentId,
      "请选择接收部门",
    );
    if (targetDepartmentId === sourceDepartmentId)
      throw new AppError(400, "接收部门不能与出库部门相同");
    const targetDepartment = await getDepartment(tx, targetDepartmentId);
    const targetItemId = await getOrCreateDepartmentItemCopy(
      tx,
      item,
      targetDepartmentId,
    );
    const costLayers = await allocateFifoTransferCostLayers(
      tx,
      itemId,
      quantity,
    );
    const transactionId = await createInventoryTransaction(tx, {
      businessType: "transfer",
      valueScope: "internal",
      occurredAt: createdAt,
      notes,
      user,
    });
    let firstOutboundMovementId: number | null = null;

    for (const costLayer of costLayers) {
      const outboundResult = await insertStockMovement(tx, {
        departmentId: sourceDepartmentId,
        transactionId,
        relatedDepartmentId: targetDepartmentId,
        itemId,
        supplierId: costLayer.supplierId,
        movementType: "outbound",
        flowType: "transfer_out",
        sourceType: "other",
        quantityDelta: subtractDecimals("0", costLayer.quantity),
        amount: costLayer.amount === null ? null : -costLayer.amount,
        reason: `调拨给${targetDepartment.name}`,
        notes,
        operatorUserId: user.id,
        operatorName: user.displayName,
        createdAt,
      });
      if (firstOutboundMovementId === null)
        firstOutboundMovementId = outboundResult.insertId;
      await insertStockMovement(tx, {
        departmentId: targetDepartmentId,
        transactionId,
        relatedDepartmentId: sourceDepartmentId,
        itemId: targetItemId,
        supplierId: costLayer.supplierId,
        movementType: "inbound",
        flowType: "transfer_in",
        sourceType: "other",
        quantityDelta: costLayer.quantity,
        amount: costLayer.amount,
        reason: `${user.departmentName ?? "部门"}调拨入库`,
        notes,
        operatorUserId: user.id,
        operatorName: user.displayName,
        createdAt,
      });
    }
    await softDeleteZeroStockItem(tx, itemId);
    return getMovement(tx, firstOutboundMovementId ?? 0);
  }

  const usagePersonName = requiredText(
    input.usagePersonName ?? input.reason ?? "",
    "使用人不能为空",
  );
  await getOrCreateUsagePerson(tx, usagePersonName);
  const consumeCostAmount = totalFifoCost(
    await allocateFifoTransferCostLayers(tx, itemId, quantity),
  );
  const transactionId = await createInventoryTransaction(tx, {
    businessType: "consume",
    valueScope: "external_out",
    occurredAt: createdAt,
    notes,
    user,
  });
  const result = await insertStockMovement(tx, {
    departmentId: sourceDepartmentId,
    transactionId,
    relatedDepartmentId: null,
    itemId,
    movementType: "outbound",
    flowType: "consume",
    sourceType: "other",
    quantityDelta: -quantity,
    amount: consumeCostAmount === null ? null : -consumeCostAmount,
    reason: usagePersonName,
    notes,
    operatorUserId: user.id,
    operatorName: user.displayName,
    createdAt,
  });

  if (item.requiresRecycling) {
    await upsertPendingRecyclingRecord(tx, {
      itemId,
      movementId: result.insertId,
      category: item.category,
      itemName: item.name,
      sku: item.sku,
      usagePersonName,
      quantity,
      outboundAt: createdAt,
      outboundDate: outboundAt,
      outboundNotes: notes,
    });
  }

  await softDeleteZeroStockItem(tx, itemId);
  return getMovement(tx, result.insertId);
}

export async function createProductOutboundDraft(
  db: AppDatabase,
  input: ProductOutboundDraftInput,
  user: AuthUser,
) {
  const prepared = await prepareProductOutbound(db, input, user);
  return withTransaction(db, async (tx) => {
    await lockProductOutboundComponents(tx, prepared);
    await assertProductOutboundAvailable(tx, prepared);

    const draftResult = await tx
      .prepare(
        `
        INSERT INTO product_outbound_drafts (
          product_name, project_name, source_department_id,
          finished_quantity, notes, outbound_at, status, created_by_user_id
        )
        VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
      `,
      )
      .run(
        prepared.productName,
        prepared.projectName,
        prepared.sourceDepartmentId,
        prepared.finishedQuantity,
        prepared.notes,
        prepared.createdAt,
        user.id,
      );

    await insertProductOutboundDraftLines(tx, draftResult.insertId, prepared);
    return getProductOutboundDraft(tx, draftResult.insertId);
  });
}

export async function updateProductOutboundDraft(
  db: AppDatabase,
  idValue: number,
  input: ProductOutboundDraftInput,
  user: AuthUser,
) {
  const id = positiveInteger(idValue, "待制作记录不存在");
  return withTransaction(db, async (tx) => {
    const draft = await lockProductOutboundDraft(tx, id);
    assertDraftEditable(draft, user);
    const prepared = await prepareProductOutbound(tx, input, user);
    const oldReservationItems = await tx
      .prepare(
        "SELECT item_id AS itemId FROM inventory_reservations WHERE draft_id = ? AND status = 'active'",
      )
      .all<{ itemId: number | string }>(id);
    const itemIds = new Set([
      ...oldReservationItems.map((row) => Number(row.itemId)),
      ...prepared.components.map((component) => component.itemId),
    ]);
    for (const itemId of [...itemIds].sort((left, right) => left - right))
      await lockStockItem(tx, itemId, prepared.sourceDepartmentId);
    await assertProductOutboundAvailable(tx, prepared, id);

    await tx
      .prepare(
        `
        UPDATE product_outbound_drafts
        SET product_name = ?, project_name = ?,
            finished_quantity = ?, notes = ?, outbound_at = ?, updated_at = UTC_TIMESTAMP()
        WHERE id = ? AND status = 'pending'
      `,
      )
      .run(
        prepared.productName,
        prepared.projectName,
        prepared.finishedQuantity,
        prepared.notes,
        prepared.createdAt,
        id,
      );
    await releaseProductOutboundReservations(tx, id);
    await tx
      .prepare(
        "DELETE FROM product_outbound_draft_components WHERE draft_id = ?",
      )
      .run(id);
    await insertProductOutboundDraftLines(tx, id, prepared);
    return getProductOutboundDraft(tx, id);
  });
}

export async function confirmProductOutboundDraft(
  db: AppDatabase,
  idValue: number,
  user: AuthUser,
) {
  const id = positiveInteger(idValue, "待制作记录不存在");
  return withTransaction(db, async (tx) => {
    const draft = await lockProductOutboundDraft(tx, id);
    assertDraftEditable(draft, user);
    const componentRows = await getProductOutboundDraftComponents(tx, id);
    const prepared = await prepareProductOutbound(
      tx,
      {
        productName: draft.product_name,
        projectName: draft.project_name,
        finishedQuantity: Number(draft.finished_quantity),
        outboundAt: (
          utcToBeijing(draft.outbound_at) ?? draft.outbound_at
        ).slice(0, 10),
        notes: draft.notes,
        components: componentRows.map((component) => ({
          itemId: Number(component.item_id),
          quantity: Number(component.quantity),
        })),
      },
      user,
    );
    const productOutbound = await finalizeProductOutboundInTransaction(
      tx,
      prepared,
      user,
      id,
    );
    await tx
      .prepare(
        `
        UPDATE inventory_reservations
        SET status = 'consumed', consumed_at = UTC_TIMESTAMP()
        WHERE draft_id = ? AND status = 'active'
      `,
      )
      .run(id);
    await tx
      .prepare(
        `
        UPDATE product_outbound_drafts
        SET status = 'confirmed', confirmed_product_outbound_id = ?, confirmed_by_user_id = ?,
            confirmed_at = UTC_TIMESTAMP(), updated_at = UTC_TIMESTAMP()
        WHERE id = ? AND status = 'pending'
      `,
      )
      .run(productOutbound.id, user.id, id);
    return productOutbound;
  });
}

export async function cancelProductOutboundDraft(
  db: AppDatabase,
  idValue: number,
  user: AuthUser,
) {
  const id = positiveInteger(idValue, "待制作记录不存在");
  return withTransaction(db, async (tx) => {
    const draft = await lockProductOutboundDraft(tx, id);
    assertDraftEditable(draft, user);
    await releaseProductOutboundReservations(tx, id);
    await tx
      .prepare(
        `
        UPDATE product_outbound_drafts
        SET status = 'cancelled', cancelled_by_user_id = ?, cancelled_at = UTC_TIMESTAMP(), updated_at = UTC_TIMESTAMP()
        WHERE id = ? AND status = 'pending'
      `,
      )
      .run(user.id, id);
    return getProductOutboundDraft(tx, id);
  });
}

export async function listProductOutboundDrafts(
  db: AppDatabase,
  departmentIds: number[] | null = null,
) {
  const where = ["pod.status = 'pending'"];
  const params: Array<number | string> = [];
  if (departmentIds?.length) {
    where.push(
      `pod.source_department_id IN (${departmentIds.map(() => "?").join(", ")})`,
    );
    params.push(...departmentIds);
  }
  const rows = await db
    .prepare(
      `
      SELECT pod.id
      FROM product_outbound_drafts pod
      WHERE ${where.join(" AND ")}
      ORDER BY pod.updated_at DESC, pod.id DESC
    `,
    )
    .all<{ id: number | string }>(...params);
  return Promise.all(
    rows.map((row) => getProductOutboundDraft(db, Number(row.id))),
  );
}

async function prepareProductOutbound(
  db: AppDatabase,
  input: ProductOutboundInput,
  user: AuthUser,
): Promise<PreparedProductOutbound> {
  const sourceDepartmentId = user.departmentId;
  if (!sourceDepartmentId) throw new AppError(403, "当前账号未绑定部门");
  const warehouseDepartmentId = await getWarehouseDepartmentId(db);
  if (sourceDepartmentId === warehouseDepartmentId)
    throw new AppError(403, "库房部门不能登记成品制作");
  const productName = requiredText(input.productName, "成品名称不能为空");
  const projectName = requiredText(input.projectName, "使用项目不能为空");
  const finishedQuantity = positiveInteger(
    input.finishedQuantity ?? 1,
    "成品数量必须大于 0",
  );
  const outboundAt =
    normalizeMovementDate(input.outboundAt, "成品日期") ?? formatBeijingDate();
  const components = mergeProductOutboundComponents(input.components);
  const componentItems = new Map<number, UsageInventorySourceItem>();
  for (const component of components) {
    const item = await getItem(db, component.itemId);
    assertItemDepartment(item, sourceDepartmentId);
    componentItems.set(component.itemId, item);
  }
  return {
    sourceDepartmentId,
    productName,
    projectName,
    finishedQuantity,
    outboundAt,
    createdAt: beijingDateToUtcDateTime(outboundAt),
    notes: text(input.notes),
    components,
    componentItems,
  };
}

async function lockProductOutboundComponents(
  db: AppDatabase,
  prepared: PreparedProductOutbound,
) {
  for (const component of [...prepared.components].sort(
    (left, right) => left.itemId - right.itemId,
  )) {
    await lockStockItem(db, component.itemId, prepared.sourceDepartmentId);
  }
}

async function assertProductOutboundAvailable(
  db: AppDatabase,
  prepared: PreparedProductOutbound,
  excludeDraftId?: number,
) {
  const insufficientStock: string[] = [];
  for (const component of prepared.components) {
    const currentStock = await getAvailableStock(
      db,
      component.itemId,
      prepared.sourceDepartmentId,
      excludeDraftId,
    );
    if (
      compareDecimals(
        currentStock,
        requiredDecimal(component.quantity, "零部件数量无效"),
      ) < 0
    ) {
      const item = prepared.componentItems.get(component.itemId);
      insufficientStock.push(
        `${item?.name ?? "商品"}${item?.sku ? ` / ${item.sku}` : ""}库存不足，可用库存 ${currentStock}`,
      );
    }
  }
  if (insufficientStock.length)
    throw new AppError(409, insufficientStock.join("；"));
}

async function insertProductOutboundDraftLines(
  db: AppDatabase,
  draftId: number,
  prepared: PreparedProductOutbound,
) {
  for (const [sortOrder, component] of prepared.components.entries()) {
    await db
      .prepare(
        `
        INSERT INTO product_outbound_draft_components (draft_id, item_id, quantity, sort_order)
        VALUES (?, ?, ?, ?)
      `,
      )
      .run(draftId, component.itemId, component.quantity, sortOrder);
    await db
      .prepare(
        `
        INSERT INTO inventory_reservations (draft_id, item_id, department_id, quantity, status)
        VALUES (?, ?, ?, ?, 'active')
      `,
      )
      .run(
        draftId,
        component.itemId,
        prepared.sourceDepartmentId,
        component.quantity,
      );
  }
}

async function releaseProductOutboundReservations(
  db: AppDatabase,
  draftId: number,
) {
  await db
    .prepare(
      `
      UPDATE inventory_reservations
      SET status = 'released', released_at = UTC_TIMESTAMP()
      WHERE draft_id = ? AND status = 'active'
    `,
    )
    .run(draftId);
}

async function finalizeProductOutboundInTransaction(
  db: AppDatabase,
  prepared: PreparedProductOutbound,
  user: AuthUser,
  excludeDraftId?: number,
) {
  await lockProductOutboundComponents(db, prepared);
  await assertProductOutboundAvailable(db, prepared, excludeDraftId);
  const outboundResult = await db
    .prepare(
      `
      INSERT INTO product_outbounds (
        product_name, project_name, source_department_id, finished_quantity, notes, outbound_at, operator_user_id
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `,
    )
    .run(
      prepared.productName,
      prepared.projectName,
      prepared.sourceDepartmentId,
      prepared.finishedQuantity,
      prepared.notes,
      prepared.createdAt,
      user.id,
    );
  const productOutboundId = outboundResult.insertId;
  const transactionId = await createInventoryTransaction(db, {
    businessType: "production",
    valueScope: "external_out",
    occurredAt: prepared.createdAt,
    notes: prepared.notes,
    user,
  });
  const movementNotes = productOutboundMovementNotes(
    prepared.productName,
    prepared.projectName,
    user.departmentName ?? "",
    prepared.notes,
  );
  for (const component of prepared.components) {
    const componentCostAmount = totalFifoCost(
      await allocateFifoTransferCostLayers(
        db,
        component.itemId,
        component.quantity,
      ),
    );
    const movementResult = await insertStockMovement(db, {
      departmentId: prepared.sourceDepartmentId,
      transactionId,
      relatedDepartmentId: null,
      itemId: component.itemId,
      movementType: "outbound",
      flowType: "product_component",
      sourceType: "other",
      quantityDelta: -component.quantity,
      amount: componentCostAmount === null ? null : -componentCostAmount,
      reason: `成品制作：${prepared.productName}`,
      notes: movementNotes,
      operatorUserId: user.id,
      operatorName: user.displayName,
      createdAt: prepared.createdAt,
    });
    await db
      .prepare(
        `
        INSERT INTO product_outbound_components (product_outbound_id, item_id, movement_id, quantity)
        VALUES (?, ?, ?, ?)
      `,
      )
      .run(
        productOutboundId,
        component.itemId,
        movementResult.insertId,
        component.quantity,
      );
  }
  for (const component of prepared.components)
    await softDeleteZeroStockItem(db, component.itemId);
  return getProductOutbound(db, productOutboundId);
}

async function lockProductOutboundDraft(db: AppDatabase, id: number) {
  const draft = await db
    .prepare(
      `
      SELECT
        pod.id,
        pod.product_name,
        pod.project_name,
        pod.source_department_id,
        sd.name AS sourceDepartmentName,
        pod.finished_quantity,
        pod.notes,
        pod.outbound_at,
        pod.status,
        pod.confirmed_product_outbound_id,
        pod.created_by_user_id,
        pod.created_at,
        pod.updated_at,
        pod.confirmed_at,
        pod.cancelled_at
      FROM product_outbound_drafts pod
      JOIN departments sd ON sd.id = pod.source_department_id
      WHERE pod.id = ?
      FOR UPDATE
    `,
    )
    .get<ProductOutboundDraftRow>(id);
  if (!draft) throw new AppError(404, "待制作记录不存在");
  return draft;
}

function assertDraftEditable(draft: ProductOutboundDraftRow, user: AuthUser) {
  if (draft.status !== "pending")
    throw new AppError(409, "待制作记录已确认或取消");
  if (draft.source_department_id !== user.departmentId)
    throw new AppError(403, "只能操作本部门的待制作记录");
}

async function getProductOutboundDraftComponents(
  db: AppDatabase,
  draftId: number,
) {
  return db
    .prepare(
      `
      SELECT
        poc.id, poc.draft_id, poc.item_id, poc.quantity, poc.sort_order,
        i.name AS itemName, i.sku, i.category, i.unit
      FROM product_outbound_draft_components poc
      JOIN items i ON i.id = poc.item_id
      WHERE poc.draft_id = ?
      ORDER BY poc.sort_order, poc.id
    `,
    )
    .all<ProductOutboundDraftComponentRow>(draftId);
}

async function getProductOutboundDraft(db: AppDatabase, id: number) {
  const draft = await db
    .prepare(
      `
      SELECT
        pod.id,
        pod.product_name,
        pod.project_name,
        pod.source_department_id,
        sd.name AS sourceDepartmentName,
        pod.finished_quantity,
        pod.notes,
        pod.outbound_at,
        pod.status,
        pod.confirmed_product_outbound_id,
        pod.created_by_user_id,
        pod.created_at,
        pod.updated_at,
        pod.confirmed_at,
        pod.cancelled_at
      FROM product_outbound_drafts pod
      JOIN departments sd ON sd.id = pod.source_department_id
      WHERE pod.id = ?
    `,
    )
    .get<ProductOutboundDraftRow>(id);
  if (!draft) throw new AppError(404, "待制作记录不存在");
  return mapProductOutboundDraft(
    draft,
    await getProductOutboundDraftComponents(db, id),
  );
}

function mapProductOutboundDraft(
  row: ProductOutboundDraftRow,
  components: ProductOutboundDraftComponentRow[],
) {
  return {
    id: Number(row.id),
    productName: row.product_name,
    projectName: row.project_name,
    sourceDepartmentId: Number(row.source_department_id),
    sourceDepartmentName: row.sourceDepartmentName,
    finishedQuantity: Number(row.finished_quantity),
    notes: row.notes,
    outboundAt: utcToBeijing(row.outbound_at) ?? row.outbound_at,
    status: row.status,
    confirmedProductOutboundId:
      row.confirmed_product_outbound_id === null
        ? null
        : Number(row.confirmed_product_outbound_id),
    createdByUserId:
      row.created_by_user_id === null ? null : Number(row.created_by_user_id),
    createdAt: utcToBeijing(row.created_at) ?? row.created_at,
    updatedAt: utcToBeijing(row.updated_at) ?? row.updated_at,
    confirmedAt: utcToBeijing(row.confirmed_at),
    cancelledAt: utcToBeijing(row.cancelled_at),
    components: components.map((component) => ({
      id: Number(component.id),
      draftId: Number(component.draft_id),
      itemId: Number(component.item_id),
      quantity: Number(component.quantity),
      itemName: component.itemName,
      sku: component.sku,
      category: component.category,
      unit: component.unit,
    })),
  };
}

export async function listProductOutbounds(
  db: AppDatabase,
  filters: ProductOutboundListFilters = {},
  includeCosts = false,
) {
  const where: string[] = [];
  const params: Array<number | string> = [];
  if (filters.departmentIds?.length) {
    where.push(
      `po.source_department_id IN (${filters.departmentIds.map(() => "?").join(", ")})`,
    );
    params.push(...filters.departmentIds);
  }
  if (filters.dates?.length) {
    where.push(
      `YEAR(DATE_ADD(po.outbound_at, INTERVAL 8 HOUR)) IN (${filters.dates.map(() => "?").join(", ")})`,
    );
    params.push(...filters.dates);
  }

  const rows = await db
    .prepare(
      `
      SELECT
        po.id,
        po.product_name,
        po.project_name,
        po.source_department_id,
        sd.name AS sourceDepartmentName,
        po.finished_quantity,
        po.notes,
        po.outbound_at,
        po.created_at
      FROM product_outbounds po
      JOIN departments sd ON sd.id = po.source_department_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY DATE(DATE_ADD(po.outbound_at, INTERVAL 8 HOUR)) DESC, po.id DESC
    `,
    )
    .all<ProductOutboundRow>(...params);

  const ids = rows.map((row) => Number(row.id));
  const componentsByOutbound = await listProductOutboundComponents(db, ids);
  const costsByOutbound = includeCosts
    ? await listProductOutboundCosts(db, ids)
    : new Map<number, number | null>();
  return rows.map((row) => {
    const id = Number(row.id);
    return mapProductOutbound(
      row,
      componentsByOutbound.get(id) ?? [],
      includeCosts ? (costsByOutbound.get(id) ?? null) : undefined,
    );
  });
}

export async function listMovements(db: AppDatabase) {
  const rows = await db
    .prepare(
      `
      SELECT
        sm.id,
        sm.transaction_id AS transactionId,
        sm.item_id AS itemId,
        i.name AS itemName,
        i.sku,
        i.category,
        i.unit,
        sm.department_id AS departmentId,
        d.name AS departmentName,
        sm.related_department_id AS relatedDepartmentId,
        rd.name AS relatedDepartmentName,
        sm.movement_type AS movementType,
        sm.flow_type AS flowType,
        sm.source_type AS sourceType,
        sm.quantity_delta AS quantityDelta,
        sm.external_order_no AS externalOrderNo,
        s.name AS supplierName,
        sm.amount,
        pir.source_quantity AS sourceQuantity,
        pir.source_unit_price AS sourceUnitPrice,
        pir.source_total_amount AS sourceAmount,
        sm.reason,
        sm.notes,
        sm.operator_name AS operatorName,
        sm.created_at AS createdAt,
        transactions.business_type AS businessType,
        transactions.value_scope AS valueScope
      FROM stock_movements sm
      JOIN items i ON i.id = sm.item_id
      JOIN departments d ON d.id = sm.department_id
      LEFT JOIN departments rd ON rd.id = sm.related_department_id
      LEFT JOIN suppliers s ON s.id = sm.supplier_id
      LEFT JOIN purchase_import_rows pir ON pir.movement_id = sm.id
      LEFT JOIN inventory_transactions transactions ON transactions.id = sm.transaction_id
      ORDER BY sm.created_at DESC, sm.id DESC
    `,
    )
    .all<MovementRow>();

  const transactionTotals = inventoryTransactionTotals(rows);
  return rows.map((row) =>
    mapMovement(
      row,
      row.transactionId === null
        ? null
        : (transactionTotals.get(Number(row.transactionId)) ?? null),
    ),
  );
}

export async function listSupplierPurchases(db: AppDatabase) {
  const rows = await db
    .prepare(
      `
      SELECT
        sm.id,
        s.name AS supplierName,
        sm.created_at AS purchasedAt,
        i.name AS itemName,
        i.sku,
        i.unit,
        sm.quantity_delta AS quantity,
        sm.amount,
        pir.source_quantity AS sourceQuantity,
        pir.source_unit_price AS sourceUnitPrice,
        pir.source_total_amount AS sourceAmount,
        sm.notes
      FROM stock_movements sm
      JOIN items i ON i.id = sm.item_id
      JOIN departments d ON d.id = sm.department_id
      LEFT JOIN suppliers s ON s.id = sm.supplier_id
      LEFT JOIN purchase_import_rows pir ON pir.movement_id = sm.id
      WHERE d.is_warehouse = 1
        AND sm.movement_type = 'inbound'
        AND sm.flow_type = 'manual_inbound'
        AND sm.source_type = 'purchase'
      ORDER BY
        CASE WHEN s.name IS NULL OR TRIM(s.name) = '' THEN 1 ELSE 0 END,
        s.name,
        sm.created_at DESC,
        sm.id DESC
    `,
    )
    .all<SupplierPurchaseRow>();

  return rows.map((row) => {
    const quantity = Number(row.quantity);
    const amount = row.amount === null ? null : Number(row.amount);
    return {
      id: Number(row.id),
      supplierName: text(row.supplierName) || null,
      purchasedAt: utcToBeijing(row.purchasedAt) ?? row.purchasedAt,
      itemName: row.itemName,
      sku: row.sku,
      unit: row.unit,
      quantity,
      unitPrice: movementUnitPrice(amount, quantity),
      amount,
      sourceQuantity: row.sourceQuantity,
      sourceUnitPrice: row.sourceUnitPrice,
      sourceAmount: row.sourceAmount,
      notes: row.notes,
    };
  });
}

export async function listDepartmentRecentInbounds(
  db: AppDatabase,
  departmentId: number,
): Promise<DepartmentRecentInboundGroup[]> {
  const rows = await db
    .prepare(
      `
      SELECT
        sm.id,
        sm.item_id AS itemId,
        COALESCE(pib.created_at, transactions.created_at) AS registeredAt,
        COALESCE(NULLIF(sm.operator_name, ''), NULLIF(pib.operator_name, ''), '') AS operatorName,
        sm.created_at AS purchasedAt,
        i.category,
        i.name AS itemName,
        i.sku,
        i.unit,
        i.requires_recycling AS requiresRecycling,
        sm.quantity_delta AS quantity,
        sm.amount,
        sm.raw_text AS rawText,
        pir.source_quantity AS sourceQuantity,
        pir.source_unit_price AS sourceUnitPrice,
        pir.source_total_amount AS sourceAmount,
        s.name AS supplierName,
        sm.notes,
        pir.batch_id AS batchId,
        pir.source_row_number AS sourceRowNumber,
        pib.original_filename AS originalFilename,
        pib.sheet_name AS sheetName,
        pib.row_count AS batchRowCount,
        pib.total_quantity AS batchTotalQuantity,
        pib.total_amount AS batchTotalAmount
      FROM stock_movements sm
      JOIN items i ON i.id = sm.item_id
      JOIN departments d ON d.id = sm.department_id
      LEFT JOIN suppliers s ON s.id = sm.supplier_id
      LEFT JOIN inventory_transactions transactions ON transactions.id = sm.transaction_id
      LEFT JOIN purchase_import_rows pir ON pir.movement_id = sm.id
      LEFT JOIN purchase_import_batches pib ON pib.id = pir.batch_id
      WHERE sm.department_id = ?
        AND d.is_warehouse = 1
        AND sm.movement_type = 'inbound'
        AND sm.flow_type = 'manual_inbound'
        AND sm.source_type = 'purchase'
        AND COALESCE(pib.created_at, transactions.created_at) >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 168 HOUR)
      ORDER BY registeredAt DESC, sm.id DESC
    `,
    )
    .all<DepartmentRecentInboundRow>(departmentId);

  const usageStatuses = await listPurchaseInboundUsageStatuses(db, rows);

  const groups: DepartmentRecentInboundGroup[] = [];
  const batchGroups = new Map<number, DepartmentRecentInboundGroup>();

  for (const row of rows) {
    const record = mapDepartmentRecentInboundRecord(
      row,
      usageStatuses.get(Number(row.id)) ?? "consumed",
    );
    const batchId = row.batchId === null ? null : Number(row.batchId);
    if (batchId === null) {
      groups.push({
        id: `manual:${record.id}`,
        kind: "manual",
        registeredAt: record.registeredAt,
        operatorName: record.operatorName,
        batchId: null,
        originalFilename: null,
        sheetName: null,
        rowCount: 1,
        totalQuantity: record.quantity,
        totalAmount: record.amount,
        records: [record],
      });
      continue;
    }

    let group = batchGroups.get(batchId);
    if (!group) {
      group = {
        id: `excel:${batchId}`,
        kind: "excel",
        registeredAt: record.registeredAt,
        operatorName: record.operatorName,
        batchId,
        originalFilename: row.originalFilename,
        sheetName: row.sheetName,
        rowCount: Number(row.batchRowCount ?? 0),
        totalQuantity: Number(row.batchTotalQuantity ?? 0),
        totalAmount:
          row.batchTotalAmount === null ? null : Number(row.batchTotalAmount),
        records: [],
      };
      batchGroups.set(batchId, group);
      groups.push(group);
    }
    group.records.push(record);
  }

  for (const group of batchGroups.values()) {
    group.records.sort(
      (left, right) =>
        (left.sourceRowNumber ?? 0) - (right.sourceRowNumber ?? 0),
    );
  }
  return groups;
}

export async function listDepartmentRecentOutbounds(
  db: AppDatabase,
  departmentId: number,
): Promise<DepartmentRecentOutboundRecord[]> {
  const rows = await db
    .prepare(
      `
      SELECT
        sm.id,
        COALESCE(transactions.created_at, sm.created_at) AS registeredAt,
        sm.created_at AS createdAt,
        d.name AS departmentName,
        i.category,
        i.name AS itemName,
        i.sku,
        i.unit,
        sm.movement_type AS movementType,
        sm.flow_type AS flowType,
        sm.quantity_delta AS quantityDelta,
        sm.reason,
        sm.notes,
        sm.operator_name AS operatorName
      FROM stock_movements sm
      JOIN items i ON i.id = sm.item_id
      JOIN departments d ON d.id = sm.department_id
      LEFT JOIN inventory_transactions transactions ON transactions.id = sm.transaction_id
      WHERE sm.department_id = ?
        AND d.is_warehouse = 1
        AND sm.movement_type = 'outbound'
        AND COALESCE(transactions.created_at, sm.created_at) >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 168 HOUR)
      ORDER BY registeredAt DESC, sm.id DESC
    `,
    )
    .all<DepartmentRecentOutboundRow>(departmentId);

  return rows.map((row) => ({
    id: Number(row.id),
    registeredAt: utcToBeijing(row.registeredAt) ?? row.registeredAt,
    createdAt: utcToBeijing(row.createdAt) ?? row.createdAt,
    departmentName: row.departmentName,
    category: row.category,
    itemName: row.itemName,
    sku: row.sku,
    unit: row.unit,
    movementType: "outbound",
    flowType: row.flowType,
    quantityDelta: Number(row.quantityDelta),
    reason: row.reason,
    notes: row.notes,
    operatorName: row.operatorName,
  }));
}

function mapDepartmentRecentInboundRecord(
  row: DepartmentRecentInboundRow,
  usageStatus: PurchaseInboundUsageStatus,
): DepartmentRecentInboundRecord {
  const quantity = Number(row.quantity);
  const amount = row.amount === null ? null : Number(row.amount);
  const storedUnitPrice = directInboundUnitPrice(row.rawText);
  return {
    id: Number(row.id),
    itemId: Number(row.itemId),
    registeredAt: utcToBeijing(row.registeredAt) ?? row.registeredAt,
    operatorName: text(row.operatorName),
    purchasedAt: utcToBeijing(row.purchasedAt) ?? row.purchasedAt,
    category: row.category,
    itemName: row.itemName,
    sku: row.sku,
    unit: row.unit,
    requiresRecycling: Boolean(Number(row.requiresRecycling)),
    quantity,
    unitPrice:
      row.sourceUnitPrice === null
        ? (storedUnitPrice ?? movementUnitPrice(amount, quantity))
        : Number(row.sourceUnitPrice),
    amount,
    sourceQuantity: row.sourceQuantity,
    sourceUnitPrice: row.sourceUnitPrice,
    sourceAmount: row.sourceAmount,
    supplierName: text(row.supplierName) || null,
    notes: row.notes,
    sourceRowNumber:
      row.sourceRowNumber === null ? null : Number(row.sourceRowNumber),
    canEdit: usageStatus === "unused",
    editBlockedReason:
      usageStatus === "consumed"
        ? "本笔入库已有数量被后续领用，不能修改"
        : usageStatus === "reserved"
          ? "本笔入库已有数量被待制作单预留，不能修改"
          : null,
    usageStatus,
  };
}

async function listPurchaseInboundUsageStatuses(
  db: AppDatabase,
  targets: Array<Pick<DepartmentRecentInboundRow, "id" | "itemId">>,
) {
  const itemIds = [
    ...new Set(targets.map((target) => Number(target.itemId)).filter(Boolean)),
  ];
  if (!itemIds.length) return new Map<number, PurchaseInboundUsageStatus>();
  const placeholders = itemIds.map(() => "?").join(", ");
  const movements = await db
    .prepare(
      `
      SELECT id, item_id AS itemId, quantity_delta AS quantityDelta, created_at AS createdAt
      FROM stock_movements
      WHERE item_id IN (${placeholders})
      ORDER BY item_id, created_at, id
    `,
    )
    .all<PurchaseInboundUsageMovementRow>(...itemIds);
  const reservations = await db
    .prepare(
      `
      SELECT item_id AS itemId, COALESCE(SUM(quantity), 0) AS quantity
      FROM inventory_reservations
      WHERE status = 'active' AND item_id IN (${placeholders})
      GROUP BY item_id
    `,
    )
    .all<{ itemId: number | string; quantity: number | string }>(...itemIds);
  const reservationsByItem = new Map(
    reservations.map((row) => [
      Number(row.itemId),
      requiredDecimal(row.quantity, "预留库存数量无效"),
    ]),
  );
  return calculatePurchaseInboundUsageStatuses(
    movements,
    reservationsByItem,
    new Set(targets.map((target) => Number(target.id))),
  );
}

function calculatePurchaseInboundUsageStatuses(
  movements: PurchaseInboundUsageMovementRow[],
  reservationsByItem: Map<number, string>,
  targetIds: Set<number>,
) {
  const queues = new Map<number, PurchaseInboundUsageLayer[]>();
  const layersById = new Map<number, PurchaseInboundUsageLayer>();
  for (const movement of [...movements].sort(compareUsageMovements)) {
    const itemId = Number(movement.itemId);
    const quantityDelta = requiredDecimal(
      movement.quantityDelta,
      "库存流水数量无效",
    );
    const queue = queues.get(itemId) ?? [];
    queues.set(itemId, queue);
    if (compareDecimals(quantityDelta, "0") > 0) {
      const layer = {
        id: Number(movement.id),
        originalQuantity: quantityDelta,
        remainingQuantity: quantityDelta,
      };
      queue.push(layer);
      layersById.set(layer.id, layer);
    } else if (compareDecimals(quantityDelta, "0") < 0) {
      consumePurchaseInboundUsageLayers(
        queue,
        subtractDecimals("0", quantityDelta),
      );
    }
  }

  const statuses = new Map<number, PurchaseInboundUsageStatus>();
  for (const targetId of targetIds) {
    const layer = layersById.get(targetId);
    statuses.set(
      targetId,
      layer &&
        compareDecimals(layer.remainingQuantity, layer.originalQuantity) === 0
        ? "unused"
        : "consumed",
    );
  }

  for (const [itemId, reservation] of reservationsByItem) {
    if (compareDecimals(reservation, "0") <= 0) continue;
    consumePurchaseInboundUsageLayers(queues.get(itemId) ?? [], reservation);
  }
  for (const targetId of targetIds) {
    if (statuses.get(targetId) !== "unused") continue;
    const layer = layersById.get(targetId);
    if (
      !layer ||
      compareDecimals(layer.remainingQuantity, layer.originalQuantity) !== 0
    )
      statuses.set(targetId, "reserved");
  }
  return statuses;
}

function compareUsageMovements(
  left: PurchaseInboundUsageMovementRow,
  right: PurchaseInboundUsageMovementRow,
) {
  return (
    Number(left.itemId) - Number(right.itemId) ||
    left.createdAt.localeCompare(right.createdAt) ||
    Number(left.id) - Number(right.id)
  );
}

function consumePurchaseInboundUsageLayers(
  queue: PurchaseInboundUsageLayer[],
  quantityValue: string,
) {
  let remaining = quantityValue;
  while (compareDecimals(remaining, "0") > 0 && queue.length) {
    const layer = queue[0];
    const consumed =
      compareDecimals(layer.remainingQuantity, remaining) <= 0
        ? layer.remainingQuantity
        : remaining;
    layer.remainingQuantity = subtractDecimals(
      layer.remainingQuantity,
      consumed,
    );
    remaining = subtractDecimals(remaining, consumed);
    if (compareDecimals(layer.remainingQuantity, "0") <= 0) queue.shift();
  }
}

async function resolveItemId(
  db: AppDatabase,
  input: Partial<ItemInput>,
  departmentId: number,
): Promise<number> {
  if (typeof input.requiresRecycling !== "boolean")
    throw new AppError(400, "回收属性必须填写");
  const requestedRequiresRecycling = input.requiresRecycling;

  if (input.id) {
    await lockStockItem(db, input.id, departmentId);
    const item = await getItem(db, input.id);
    assertItemDepartment(item, departmentId);
    assertInboundRecyclingRequirement({
      currentRequiresRecycling: item.requiresRecycling,
      requestedRequiresRecycling,
    });
    return input.id;
  }

  const name = requiredText(input.name, "商品名称不能为空");
  const sku = text(input.sku);
  const category = requiredText(input.category, "品种类别不能为空");
  const unit = requiredText(input.unit, "单位不能为空");
  await ensureItemCategory(db, category);

  const existing = await db
    .prepare(
      "SELECT id, requires_recycling AS requiresRecycling FROM items WHERE department_id = ? AND category = ? AND name = ? AND sku = ? AND unit = ? FOR UPDATE",
    )
    .get<{ id: number; requiresRecycling: number | string }>(
      departmentId,
      category,
      name,
      sku,
      unit,
    );
  if (existing) {
    assertInboundRecyclingRequirement({
      currentRequiresRecycling: Boolean(Number(existing.requiresRecycling)),
      requestedRequiresRecycling,
    });
    await db
      .prepare(
        "UPDATE items SET deleted_at = NULL, updated_at = UTC_TIMESTAMP() WHERE id = ?",
      )
      .run(existing.id);
    return existing.id;
  }

  const result = await db
    .prepare(
      `
      INSERT INTO items (department_id, name, sku, category, unit, min_stock, requires_recycling, notes)
      VALUES (?, ?, ?, ?, ?, 0, ?, '')
    `,
    )
    .run(
      departmentId,
      name,
      sku,
      category,
      unit,
      requestedRequiresRecycling ? 1 : 0,
    );
  return result.insertId;
}

interface ProductOutboundDraftRow {
  id: number;
  product_name: string;
  project_name: string;
  source_department_id: number;
  sourceDepartmentName: string;
  finished_quantity: number | string;
  notes: string;
  outbound_at: string;
  status: "pending" | "confirmed" | "cancelled";
  confirmed_product_outbound_id: number | null;
  created_by_user_id: number | null;
  created_at: string;
  updated_at: string;
  confirmed_at: string | null;
  cancelled_at: string | null;
}

interface ProductOutboundDraftComponentRow {
  id: number;
  draft_id: number;
  item_id: number;
  quantity: number | string;
  sort_order: number | string;
  itemName: string;
  sku: string;
  category: string;
  unit: string;
}

function assertInboundRecyclingRequirement(input: {
  currentRequiresRecycling: boolean;
  requestedRequiresRecycling: boolean;
}) {
  if (input.requestedRequiresRecycling === input.currentRequiresRecycling)
    return;

  throw new AppError(
    409,
    input.currentRequiresRecycling
      ? "该商品在商品维护中设置为需要回收，入库时必须勾选“需要回收”；如需修改，请前往商品维护。"
      : "该商品在商品维护中设置为无需回收，入库时请取消勾选“需要回收”；如需修改，请前往商品维护。",
  );
}

async function assertItemIdentityAvailable(
  db: AppDatabase,
  input: {
    id: number;
    departmentId: number;
    name: string;
    sku: string;
    category: string;
    unit: string;
  },
) {
  const row = await db
    .prepare(
      "SELECT id FROM items WHERE department_id = ? AND category = ? AND name = ? AND sku = ? AND unit = ? AND id <> ?",
    )
    .get<{ id: number }>(
      input.departmentId,
      input.category,
      input.name,
      input.sku,
      input.unit,
      input.id,
    );
  if (row)
    throw new AppError(409, "同品种类别、商品名称、规格和单位的商品已存在");
}

async function getOrCreateDepartmentItemCopy(
  db: AppDatabase,
  item: {
    category: string;
    name: string;
    sku: string;
    unit: string;
    minStock: number;
    requiresRecycling: boolean;
    notes: string;
  },
  departmentId: number,
) {
  const existing = await db
    .prepare(
      "SELECT id FROM items WHERE department_id = ? AND category = ? AND name = ? AND sku = ? AND unit = ?",
    )
    .get<{ id: number }>(
      departmentId,
      item.category,
      item.name,
      item.sku,
      item.unit,
    );
  if (existing) {
    await db
      .prepare(
        "UPDATE items SET requires_recycling = ?, notes = ?, deleted_at = NULL, updated_at = UTC_TIMESTAMP() WHERE id = ?",
      )
      .run(item.requiresRecycling ? 1 : 0, item.notes, existing.id);
    return existing.id;
  }

  const result = await db
    .prepare(
      `
      INSERT INTO items (department_id, name, sku, category, unit, min_stock, requires_recycling, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `,
    )
    .run(
      departmentId,
      item.name,
      item.sku,
      item.category,
      item.unit,
      item.minStock,
      item.requiresRecycling ? 1 : 0,
      item.notes,
    );
  return result.insertId;
}

async function itemHasReferences(db: AppDatabase, itemId: number) {
  const row = await db
    .prepare(
      `
      SELECT
        (SELECT COUNT(*) FROM stock_movements WHERE item_id = ?) +
        (SELECT COUNT(*) FROM recycling_records WHERE item_id = ?) +
        (SELECT COUNT(*) FROM product_outbound_components WHERE item_id = ?) +
        (SELECT COUNT(*) FROM product_outbound_draft_components WHERE item_id = ?) AS referenceCount
      `,
    )
    .get<{ referenceCount: number | string }>(itemId, itemId, itemId, itemId);
  return Number(row?.referenceCount ?? 0) > 0;
}

async function ensureItemCategory(db: AppDatabase, categoryValue: string) {
  const category = text(categoryValue);
  if (!category) return;

  await db
    .prepare(
      `
      INSERT INTO item_categories (name)
      VALUES (?)
      ON DUPLICATE KEY UPDATE updated_at = UTC_TIMESTAMP()
    `,
    )
    .run(category);
}

async function getOrCreateUsagePerson(db: AppDatabase, nameValue: string) {
  const name = requiredText(nameValue, "使用人不能为空");
  const existing = await db
    .prepare("SELECT id FROM usage_people WHERE name = ?")
    .get<{ id: number }>(name);
  if (existing) return existing.id;

  const result = await db
    .prepare("INSERT IGNORE INTO usage_people (name) VALUES (?)")
    .run(name);
  if (result.insertId) return result.insertId;

  const row = await db
    .prepare("SELECT id FROM usage_people WHERE name = ?")
    .get<{ id: number }>(name);
  if (!row) throw new AppError(500, "使用人保存失败，请重试");
  return row.id;
}

async function getItem(db: AppDatabase, id: number) {
  const row = await db
    .prepare(
      `
      SELECT i.*, d.name AS departmentName
      FROM items i
      JOIN departments d ON d.id = i.department_id
      WHERE i.id = ? AND i.deleted_at IS NULL
    `,
    )
    .get<ItemRow>(id);
  if (!row) throw new AppError(404, "商品不存在");
  return mapItem(row);
}

async function getDepartment(db: AppDatabase, id: number) {
  const row = await db
    .prepare(
      "SELECT id, code, name, is_warehouse FROM departments WHERE id = ?",
    )
    .get<DepartmentRow>(id);
  if (!row) throw new AppError(404, "部门不存在");
  return mapDepartment(row);
}

type InventoryBusinessType =
  | "purchase"
  | "transfer"
  | "production"
  | "consume"
  | "shipment"
  | "recovery"
  | "scrap"
  | "adjustment";
type InventoryValueScope =
  "external_in" | "internal" | "external_out" | "adjustment";

async function createInventoryTransaction(
  db: AppDatabase,
  input: {
    businessType: InventoryBusinessType;
    valueScope: InventoryValueScope;
    occurredAt?: string | null;
    notes: string;
    user: AuthUser;
  },
) {
  const result = await db
    .prepare(
      `
      INSERT INTO inventory_transactions (
        business_type, value_scope, occurred_at, notes, operator_user_id, operator_name
      )
      VALUES (?, ?, COALESCE(?, UTC_TIMESTAMP()), ?, ?, ?)
    `,
    )
    .run(
      input.businessType,
      input.valueScope,
      input.occurredAt ?? null,
      input.notes,
      input.user.id,
      input.user.displayName,
    );
  return result.insertId;
}

async function runExactDecimalInsert(
  db: AppDatabase,
  sql: string,
  params: unknown[],
) {
  // MySQL 8.0.22+ persists prepared-marker types. The text protocol keeps
  // validated decimal strings exact instead of routing them through DOUBLE.
  await db.exec(sql, params);
  const row = await db
    .prepare("SELECT LAST_INSERT_ID() AS insertId")
    .get<{ insertId: number | string }>();
  const insertId = Number(row?.insertId);
  if (!Number.isSafeInteger(insertId) || insertId <= 0)
    throw new Error("MySQL did not return a valid insert id");
  return insertId;
}

async function insertStockMovement(
  db: AppDatabase,
  input: {
    transactionId: number;
    departmentId: number;
    relatedDepartmentId: number | null;
    itemId: number;
    supplierId?: number | null;
    movementType: "inbound" | "outbound" | "adjustment";
    flowType: string;
    sourceType: "purchase" | "other";
    quantityDelta: number | string;
    amount?: number | null;
    reason: string;
    notes: string;
    operatorUserId: number;
    operatorName: string;
    createdAt?: string | null;
  },
) {
  const item = await getItem(db, input.itemId);
  assertItemDepartment(item, input.departmentId);
  const quantityDelta = requiredDecimal(input.quantityDelta, "库存数量无效");
  return db
    .prepare(
      `
      INSERT INTO stock_movements (
        transaction_id, department_id, related_department_id, item_id, supplier_id, movement_type, flow_type, source_type, quantity_delta, amount, reason, notes, operator_user_id, operator_name, raw_text, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', COALESCE(?, UTC_TIMESTAMP()))
    `,
    )
    .run(
      input.transactionId,
      input.departmentId,
      input.relatedDepartmentId,
      input.itemId,
      input.supplierId ?? null,
      input.movementType,
      input.flowType,
      input.sourceType,
      quantityDelta,
      input.amount ?? null,
      input.reason,
      input.notes,
      input.operatorUserId,
      input.operatorName,
      input.createdAt ?? null,
    );
}

async function getMovement(db: AppDatabase, id: number) {
  const movement = await db
    .prepare(
      `
      SELECT
        sm.id,
        sm.transaction_id AS transactionId,
        sm.item_id AS itemId,
        i.name AS itemName,
        i.sku,
        i.category,
        i.unit,
        sm.department_id AS departmentId,
        d.name AS departmentName,
        sm.related_department_id AS relatedDepartmentId,
        rd.name AS relatedDepartmentName,
        sm.movement_type AS movementType,
        sm.flow_type AS flowType,
        sm.source_type AS sourceType,
        sm.quantity_delta AS quantityDelta,
        sm.external_order_no AS externalOrderNo,
        s.name AS supplierName,
        sm.amount,
        sm.reason,
        sm.notes,
        sm.operator_name AS operatorName,
        sm.created_at AS createdAt,
        transactions.business_type AS businessType,
        transactions.value_scope AS valueScope
      FROM stock_movements sm
      JOIN items i ON i.id = sm.item_id
      JOIN departments d ON d.id = sm.department_id
      LEFT JOIN departments rd ON rd.id = sm.related_department_id
      LEFT JOIN suppliers s ON s.id = sm.supplier_id
      LEFT JOIN inventory_transactions transactions ON transactions.id = sm.transaction_id
      WHERE sm.id = ?
    `,
    )
    .get<MovementRow>(id);
  if (!movement) throw new AppError(404, "流水不存在");
  const transactionAmountDelta =
    movement.transactionId === null
      ? null
      : await getInventoryTransactionAmountDelta(db, movement.transactionId);
  return mapMovement(movement, transactionAmountDelta);
}

async function getProductOutbound(
  db: AppDatabase,
  id: number,
  includeCosts = false,
) {
  const outbound = await db
    .prepare(
      `
      SELECT
        po.id,
        po.product_name,
        po.project_name,
        po.source_department_id,
        sd.name AS sourceDepartmentName,
        po.finished_quantity,
        po.notes,
        po.outbound_at,
        po.created_at
      FROM product_outbounds po
      JOIN departments sd ON sd.id = po.source_department_id
      WHERE po.id = ?
    `,
    )
    .get<ProductOutboundRow>(id);
  if (!outbound) throw new AppError(404, "成品制作记录不存在");

  const componentsByOutbound = await listProductOutboundComponents(db, [id]);
  const costsByOutbound = includeCosts
    ? await listProductOutboundCosts(db, [id])
    : new Map<number, number | null>();
  return mapProductOutbound(
    outbound,
    componentsByOutbound.get(id) ?? [],
    includeCosts ? (costsByOutbound.get(id) ?? null) : undefined,
  );
}

async function listProductOutboundComponents(
  db: AppDatabase,
  productOutboundIds: number[],
) {
  const ids = uniqueDatabaseIds(productOutboundIds);
  const componentsByOutbound = new Map<number, ProductOutboundComponentRow[]>();
  if (!ids.length) return componentsByOutbound;

  const rows = await db
    .prepare(
      `
      SELECT
        poc.id,
        poc.product_outbound_id,
        poc.item_id,
        poc.movement_id,
        poc.quantity,
        sm.amount,
        i.name AS itemName,
        i.sku,
        i.category,
        i.unit
      FROM product_outbound_components poc
      JOIN items i ON i.id = poc.item_id
      LEFT JOIN stock_movements sm ON sm.id = poc.movement_id
      WHERE poc.product_outbound_id IN (${sqlPlaceholders(ids)})
      ORDER BY poc.product_outbound_id, poc.id
    `,
    )
    .all<ProductOutboundComponentRow>(...ids);
  return groupRowsById(rows, (row) => Number(row.product_outbound_id));
}

async function listProductOutboundCosts(
  db: AppDatabase,
  productOutboundIds: number[],
) {
  const ids = uniqueDatabaseIds(productOutboundIds);
  const costsByOutbound = new Map<number, number | null>();
  if (!ids.length) return costsByOutbound;

  const rows = await db
    .prepare(
      `
      SELECT
        poc.product_outbound_id AS productOutboundId,
        CASE
          WHEN SUM(CASE WHEN sm.amount IS NULL THEN 1 ELSE 0 END) > 0 THEN NULL
          ELSE ABS(SUM(sm.amount))
        END AS amount
      FROM product_outbound_components poc
      JOIN stock_movements sm ON sm.id = poc.movement_id
      WHERE poc.product_outbound_id IN (${sqlPlaceholders(ids)})
      GROUP BY poc.product_outbound_id
    `,
    )
    .all<ProductOutboundCostRow>(...ids);
  for (const row of rows) {
    costsByOutbound.set(
      Number(row.productOutboundId),
      nullableNumber(row.amount),
    );
  }
  return costsByOutbound;
}

async function getStock(db: AppDatabase, itemId: number, departmentId: number) {
  const row = await db
    .prepare(
      "SELECT COALESCE(SUM(quantity_delta), 0) AS stock FROM stock_movements WHERE item_id = ? AND department_id = ?",
    )
    .get<{ stock: number | string }>(itemId, departmentId);
  return requiredDecimal(row?.stock ?? 0, "库存数量无效");
}

async function getReservedStock(
  db: AppDatabase,
  itemId: number,
  departmentId: number,
  excludeDraftId?: number,
) {
  const condition = excludeDraftId ? "AND draft_id <> ?" : "";
  const params = excludeDraftId
    ? [itemId, departmentId, excludeDraftId]
    : [itemId, departmentId];
  const row = await db
    .prepare(
      `
      SELECT COALESCE(SUM(quantity), 0) AS quantity
      FROM inventory_reservations
      WHERE item_id = ? AND department_id = ? AND status = 'active' ${condition}
    `,
    )
    .get<{ quantity: number | string }>(...params);
  return requiredDecimal(row?.quantity ?? 0, "预留库存数量无效");
}

async function getAvailableStock(
  db: AppDatabase,
  itemId: number,
  departmentId: number,
  excludeDraftId?: number,
) {
  return subtractDecimals(
    await getStock(db, itemId, departmentId),
    await getReservedStock(db, itemId, departmentId, excludeDraftId),
  );
}

async function lockStockItem(
  db: AppDatabase,
  itemId: number,
  departmentId: number,
) {
  const row = await db
    .prepare(
      "SELECT id FROM items WHERE id = ? AND department_id = ? FOR UPDATE",
    )
    .get<{ id: number }>(itemId, departmentId);
  if (!row) throw new AppError(404, "商品不存在或不属于当前部门");
}

async function lockDepartment(db: AppDatabase, departmentId: number) {
  const row = await db
    .prepare("SELECT id FROM departments WHERE id = ? FOR UPDATE")
    .get<{ id: number }>(departmentId);
  if (!row) throw new AppError(404, "部门不存在");
}

async function getTotalStock(db: AppDatabase, itemId: number) {
  const row = await db
    .prepare(
      "SELECT COALESCE(SUM(quantity_delta), 0) AS stock FROM stock_movements WHERE item_id = ?",
    )
    .get<{ stock: number | string }>(itemId);
  return Number(row?.stock ?? 0);
}

async function softDeleteZeroStockItem(db: AppDatabase, itemId: number) {
  await db.exec(
    `
      UPDATE items item
      LEFT JOIN (
        SELECT item_id, COALESCE(SUM(quantity_delta), 0) AS stock
        FROM stock_movements
        WHERE item_id = ?
        GROUP BY item_id
      ) totals ON totals.item_id = item.id
      SET item.deleted_at = COALESCE(item.deleted_at, UTC_TIMESTAMP()), item.updated_at = UTC_TIMESTAMP()
      WHERE item.id = ?
        AND item.min_stock = 0
        AND COALESCE(totals.stock, 0) = 0
    `,
    [itemId, itemId],
  );
}

async function getManagedUser(db: AppDatabase, id: number) {
  return mapManagedUser(await getManagedUserRow(db, id));
}

async function getManagedUserRow(db: AppDatabase, id: number) {
  const row = await db
    .prepare(
      `
      SELECT
        u.id,
        u.username,
        u.display_name,
        u.role,
        u.department_id,
        d.name AS departmentName,
        u.active,
        u.created_at,
        u.updated_at
      FROM users u
      LEFT JOIN departments d ON d.id = u.department_id
      WHERE u.id = ?
    `,
    )
    .get<ManagedUserRow>(id);
  if (!row) throw new AppError(404, "员工账号不存在");
  return row;
}

async function requireExistingDepartmentId(db: AppDatabase, value: unknown) {
  const departmentId = positiveInteger(value, "请选择部门");
  const department = await db
    .prepare("SELECT id FROM departments WHERE id = ?")
    .get<{ id: number }>(departmentId);
  if (!department) throw new AppError(400, "部门不存在");
  return departmentId;
}

async function assertUsernameAvailable(db: AppDatabase, username: string) {
  const existing = await db
    .prepare("SELECT id FROM users WHERE username = ?")
    .get<{ id: number }>(username);
  if (existing) throw new AppError(409, "用户名已存在");
}

function isSystemUsername(username: string) {
  return systemUsernames.has(username.toLocaleLowerCase());
}

function assertMutableUser(row: ManagedUserRow) {
  if (isSystemUsername(row.username))
    throw new AppError(403, "系统内置账号不允许修改");
  if (row.role !== "staff") throw new AppError(403, "只能管理员工账号");
}

function withTransaction<T>(
  db: AppDatabase,
  fn: (tx: AppDatabase) => Promise<T>,
): Promise<T> {
  return db.transaction(fn);
}

function mapDepartment(row: DepartmentRow) {
  return {
    id: Number(row.id),
    code: row.code,
    name: row.name,
    isWarehouse: Boolean(Number(row.is_warehouse)),
  };
}

function mapManagedUser(row: ManagedUserRow) {
  return {
    id: Number(row.id),
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    departmentId: row.department_id === null ? null : Number(row.department_id),
    departmentName: row.departmentName,
    active: Boolean(Number(row.active)),
    isSystem: isSystemUsername(row.username),
    createdAt: utcToBeijing(row.created_at) ?? row.created_at,
    updatedAt: utcToBeijing(row.updated_at) ?? row.updated_at,
  };
}

function mapItem(row: ItemRow) {
  return {
    id: Number(row.id),
    departmentId: Number(row.department_id),
    departmentName: row.departmentName,
    name: row.name,
    sku: row.sku,
    category: row.category,
    unit: row.unit,
    minStock: Number(row.min_stock),
    requiresRecycling: Boolean(Number(row.requires_recycling)),
    notes: row.notes,
    createdAt: utcToBeijing(row.created_at) ?? row.created_at,
    updatedAt: utcToBeijing(row.updated_at) ?? row.updated_at,
  };
}

function mapInventoryRow(row: InventoryRow) {
  const stock = Number(row.stock);
  const reservedStock = Number(row.reservedStock ?? 0);
  const availableStock = Number(row.availableStock ?? stock - reservedStock);
  return {
    id: Number(row.id),
    name: row.name,
    sku: row.sku,
    category: row.category,
    unit: row.unit,
    minStock: Number(row.minStock),
    requiresRecycling: Boolean(Number(row.requiresRecycling)),
    notes: row.notes,
    departmentId: Number(row.departmentId),
    departmentName: row.departmentName,
    stock,
    reservedStock,
    availableStock,
    inboundAveragePrice:
      row.inboundAveragePrice === null ? null : Number(row.inboundAveragePrice),
    lowStock: (availableStock <= Number(row.minStock) ? 1 : 0) as 0 | 1,
  };
}

function mapUsagePerson(row: UsagePersonRow) {
  return {
    id: Number(row.id),
    name: row.name,
    createdAt: utcToBeijing(row.created_at) ?? row.created_at,
    updatedAt: utcToBeijing(row.updated_at) ?? row.updated_at,
  };
}

function mapRecyclingRecord(row: RecyclingRecordRow) {
  return {
    id: Number(row.id),
    itemId: Number(row.itemId),
    movementId: Number(row.movementId),
    itemName: row.itemName,
    sku: row.sku,
    category: row.category,
    unit: row.unit,
    usagePersonName: row.usagePersonName,
    quantity: Number(row.quantity),
    outboundNotes: row.outboundNotes,
    outboundAt: utcToBeijing(row.outboundAt) ?? row.outboundAt,
    recoveredAt: utcToBeijing(row.recoveredAt),
    recoveryOperatorName: row.recoveryOperatorName,
    createdAt: utcToBeijing(row.createdAt) ?? row.createdAt,
    updatedAt: utcToBeijing(row.updatedAt) ?? row.updatedAt,
  };
}

function mapMovement(
  row: MovementRow,
  transactionAmountDelta: number | null = null,
): Movement {
  const quantityDelta = Number(row.quantityDelta);
  const amount = row.amount === null ? null : Number(row.amount);
  const valueScope = (row.valueScope ??
    legacyMovementValueScope(row.flowType)) as InventoryValueScope;
  return {
    id: Number(row.id),
    rowKey: `stock:${row.id}`,
    itemId: Number(row.itemId),
    itemName: row.itemName,
    sku: row.sku,
    category: row.category,
    unit: row.unit,
    departmentId: Number(row.departmentId),
    departmentName: row.departmentName,
    relatedDepartmentId:
      row.relatedDepartmentId === null ? null : Number(row.relatedDepartmentId),
    relatedDepartmentName: row.relatedDepartmentName,
    movementType: row.movementType as "inbound" | "outbound" | "adjustment",
    flowType: row.flowType,
    sourceType: row.sourceType as "purchase" | "other",
    quantityDelta,
    externalOrderNo: row.externalOrderNo,
    supplierName: row.supplierName,
    unitPrice: movementUnitPrice(amount, quantityDelta),
    amount,
    sourceQuantity: row.sourceQuantity,
    sourceUnitPrice: row.sourceUnitPrice,
    sourceAmount: row.sourceAmount,
    transactionId:
      row.transactionId === null ? null : Number(row.transactionId),
    businessType: row.businessType ?? legacyMovementBusinessType(row.flowType),
    valueScope,
    transactionAmountDelta,
    costStatus: amount === null ? "missing" : "valued",
    reason: row.reason,
    notes: row.notes,
    operatorName: row.operatorName,
    createdAt: utcToBeijing(row.createdAt) ?? row.createdAt,
  };
}

function movementUnitPrice(amount: number | null, quantityDelta: number) {
  if (amount === null || quantityDelta === 0) return null;
  return Math.round((Math.abs(amount) / Math.abs(quantityDelta)) * 100) / 100;
}

function directInboundRawText(unitPrice: unknown) {
  const normalizedUnitPrice = optionalAmount(unitPrice);
  return normalizedUnitPrice === null
    ? ""
    : JSON.stringify({ version: 1, unitPrice: normalizedUnitPrice });
}

function directInboundUnitPrice(rawText: string) {
  if (!rawText.trim()) return null;
  try {
    const parsed = JSON.parse(rawText) as {
      version?: unknown;
      unitPrice?: unknown;
    };
    if (parsed.version !== 1) return null;
    return optionalAmount(parsed.unitPrice);
  } catch {
    return null;
  }
}

function inventoryQuantity(value: number) {
  return value;
}

function legacyMovementValueScope(flowType: string): InventoryValueScope {
  if (
    [
      "transfer_out",
      "transfer_in",
      "product_component",
      "product_inbound",
    ].includes(flowType)
  )
    return "internal";
  if (flowType === "manual_inbound") return "external_in";
  if (["consume", "shipment_outbound"].includes(flowType))
    return "external_out";
  return "adjustment";
}

function legacyMovementBusinessType(flowType: string): InventoryBusinessType {
  if (flowType === "manual_inbound") return "purchase";
  if (["transfer_out", "transfer_in"].includes(flowType)) return "transfer";
  if (["product_component", "product_inbound"].includes(flowType))
    return "production";
  if (flowType === "consume") return "consume";
  if (flowType === "shipment_outbound") return "shipment";
  return "adjustment";
}

function inventoryTransactionTotals(rows: MovementRow[]) {
  const totals = new Map<number, { amount: number; unknown: boolean }>();
  for (const row of rows) {
    if (row.transactionId === null) continue;
    const transactionId = Number(row.transactionId);
    const total = totals.get(transactionId) ?? { amount: 0, unknown: false };
    if (row.amount === null) total.unknown = true;
    else total.amount += Number(row.amount);
    totals.set(transactionId, total);
  }
  return new Map(
    [...totals].map(
      ([transactionId, total]) =>
        [
          transactionId,
          total.unknown ? null : roundCost(total.amount),
        ] as const,
    ),
  );
}

async function getInventoryTransactionAmountDelta(
  db: AppDatabase,
  transactionId: number,
) {
  const row = await db
    .prepare(
      `
      SELECT SUM(amount) AS amount, SUM(amount IS NULL) AS unknownCount
      FROM stock_movements
      WHERE transaction_id = ?
    `,
    )
    .get<{ amount: number | string | null; unknownCount: number | string }>(
      transactionId,
    );
  if (!row || Number(row.unknownCount) > 0 || row.amount === null) return null;
  return roundCost(Number(row.amount));
}

function roundCost(value: number) {
  return Math.round((value + Number.EPSILON) * 1_000_000) / 1_000_000;
}

function uniqueDatabaseIds(values: number[]) {
  return [
    ...new Set(values.filter((value) => Number.isInteger(value) && value > 0)),
  ];
}

function sqlPlaceholders(values: readonly unknown[]) {
  return values.map(() => "?").join(", ");
}

function groupRowsById<T>(rows: T[], id: (row: T) => number) {
  const grouped = new Map<number, T[]>();
  for (const row of rows) {
    const key = id(row);
    const values = grouped.get(key) ?? [];
    values.push(row);
    grouped.set(key, values);
  }
  return grouped;
}

function mapProductOutbound(
  row: ProductOutboundRow,
  components: ProductOutboundComponentRow[],
  costAmount?: number | null,
) {
  return {
    id: Number(row.id),
    productName: row.product_name,
    projectName: row.project_name,
    sourceDepartmentId: Number(row.source_department_id),
    sourceDepartmentName: row.sourceDepartmentName,
    finishedQuantity: Number(row.finished_quantity),
    notes: row.notes,
    ...(costAmount !== undefined ? { costAmount } : {}),
    outboundAt: utcToBeijing(row.outbound_at) ?? row.outbound_at,
    createdAt: utcToBeijing(row.created_at) ?? row.created_at,
    components: components.map((component) => ({
      id: Number(component.id),
      productOutboundId: Number(component.product_outbound_id),
      itemId: Number(component.item_id),
      movementId: Number(component.movement_id),
      quantity: Number(component.quantity),
      ...(costAmount !== undefined
        ? {
            costAmount:
              component.amount === null
                ? null
                : Math.abs(Number(component.amount)),
          }
        : {}),
      itemName: component.itemName,
      sku: component.sku,
      category: component.category,
      unit: component.unit,
    })),
  };
}

function mergeProductOutboundComponents(value: unknown) {
  if (!Array.isArray(value) || !value.length)
    throw new AppError(400, "请至少选择一个库存商品");

  const merged = new Map<number, string>();
  for (const rawComponent of value) {
    const component = rawComponent as { itemId?: unknown; quantity?: unknown };
    const itemId = positiveInteger(component.itemId, "请选择库存商品");
    const quantity = positiveQuantityDecimal(
      component.quantity,
      "零部件数量必须大于 0",
    );
    merged.set(itemId, addDecimals([merged.get(itemId) ?? "0", quantity]));
  }

  return Array.from(merged.entries()).map(([itemId, quantity]) => ({
    itemId,
    quantity: decimalToNumber(quantity),
  }));
}

function productOutboundMovementNotes(
  productName: string,
  projectName: string,
  departmentName: string,
  notes: string,
) {
  return [
    `成品：${productName}`,
    projectName ? `项目：${projectName}` : "",
    `制作部门：${departmentName}`,
    notes ? `备注：${notes}` : "",
  ]
    .filter(Boolean)
    .join("；");
}

async function getRecyclingRecordForUpdate(db: AppDatabase, id: number) {
  const [record] = await getRecyclingRecordsForUpdate(db, [id]);
  return record;
}

async function upsertPendingRecyclingRecord(
  db: AppDatabase,
  input: {
    itemId: number;
    movementId: number;
    category: string;
    itemName: string;
    sku: string;
    usagePersonName: string;
    quantity: number;
    outboundAt: string;
    outboundDate: string;
    outboundNotes: string;
  },
) {
  const existing = await db
    .prepare(
      `
      SELECT rr.id, rr.quantity
      FROM recycling_records rr
      JOIN items i ON i.id = rr.item_id
      JOIN stock_movements sm ON sm.id = rr.movement_id
      WHERE rr.recovered_at IS NULL
        AND DATE(DATE_ADD(rr.outbound_at, INTERVAL 8 HOUR)) = ?
        AND rr.usage_person_name = ?
        AND i.category = ?
        AND i.name = ?
        AND i.sku = ?
        AND sm.notes = ?
      ORDER BY rr.outbound_at DESC, rr.id DESC
      LIMIT 1
      FOR UPDATE
    `,
    )
    .get<{ id: number; quantity: number | string }>(
      input.outboundDate,
      input.usagePersonName,
      input.category,
      input.itemName,
      input.sku,
      input.outboundNotes,
    );

  if (existing) {
    await db
      .prepare(
        "UPDATE recycling_records SET quantity = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?",
      )
      .run(
        addDecimals([
          requiredDecimal(existing.quantity, "待回收数量无效"),
          requiredDecimal(input.quantity, "出库数量无效"),
        ]),
        existing.id,
      );
    return;
  }

  await db
    .prepare(
      `
      INSERT INTO recycling_records (item_id, movement_id, usage_person_name, quantity, outbound_at)
      VALUES (?, ?, ?, ?, ?)
    `,
    )
    .run(
      input.itemId,
      input.movementId,
      input.usagePersonName,
      input.quantity,
      input.outboundAt,
    );
}

async function getRecyclingRecordsForUpdate(db: AppDatabase, ids: number[]) {
  const placeholders = ids.map(() => "?").join(", ");
  return db
    .prepare(
      `
      SELECT
        rr.id,
        rr.item_id AS itemId,
        rr.movement_id AS movementId,
        i.name AS itemName,
        i.sku,
        i.category,
        i.unit,
        rr.usage_person_name AS usagePersonName,
        rr.quantity,
        sm.notes AS outboundNotes,
        rr.outbound_at AS outboundAt,
        DATE(DATE_ADD(rr.outbound_at, INTERVAL 8 HOUR)) AS outboundDate,
        rr.recovered_at AS recoveredAt,
        rr.recovery_operator_name AS recoveryOperatorName,
        rr.created_at AS createdAt,
        rr.updated_at AS updatedAt
      FROM recycling_records rr
      JOIN items i ON i.id = rr.item_id
      JOIN stock_movements sm ON sm.id = rr.movement_id
      WHERE rr.id IN (${placeholders})
      ORDER BY rr.outbound_at DESC, rr.id DESC
      FOR UPDATE
    `,
    )
    .all<RecyclingRecordForUpdateRow>(...ids);
}

function assertSameRecyclingGroup(records: RecyclingRecordForUpdateRow[]) {
  if (records.length <= 1) return;

  const first = records[0];
  const matches = records.every(
    (record) =>
      record.outboundDate === first.outboundDate &&
      record.usagePersonName === first.usagePersonName &&
      record.category === first.category &&
      record.itemName === first.itemName &&
      record.sku === first.sku &&
      record.outboundNotes === first.outboundNotes,
  );

  if (!matches)
    throw new AppError(
      400,
      "只能合并同一日期、使用人、商品、规格、品种类别和备注相同的待回收记录",
    );
}

async function applyRecyclingRecovery(
  db: AppDatabase,
  record: Pick<
    RecyclingRecordForUpdateRow,
    | "id"
    | "itemId"
    | "movementId"
    | "usagePersonName"
    | "quantity"
    | "outboundAt"
  >,
  recoveredDateTime: string,
  operatorName: string,
  recoveredQuantity: string,
) {
  const pendingQuantity = requiredDecimal(record.quantity, "待回收数量无效");

  if (compareDecimals(recoveredQuantity, pendingQuantity) === 0) {
    await db
      .prepare(
        `
        UPDATE recycling_records
        SET recovered_at = ?, recovery_operator_name = ?, recovery_recorded_at = UTC_TIMESTAMP(6), updated_at = UTC_TIMESTAMP()
        WHERE id = ?
      `,
      )
      .run(recoveredDateTime, operatorName, record.id);

    return getRecyclingRecord(db, Number(record.id));
  }

  await db
    .prepare(
      "UPDATE recycling_records SET quantity = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?",
    )
    .run(subtractDecimals(pendingQuantity, recoveredQuantity), record.id);

  const result = await db
    .prepare(
      `
      INSERT INTO recycling_records (
        item_id, movement_id, usage_person_name, quantity, outbound_at, recovered_at, recovery_operator_name, recovery_recorded_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(6))
    `,
    )
    .run(
      record.itemId,
      record.movementId,
      record.usagePersonName,
      recoveredQuantity,
      record.outboundAt,
      recoveredDateTime,
      operatorName,
    );

  return getRecyclingRecord(db, result.insertId);
}

async function getRecyclingRecord(db: AppDatabase, id: number) {
  const record = await db
    .prepare(
      `
      SELECT
        rr.id,
        rr.item_id AS itemId,
        rr.movement_id AS movementId,
        i.name AS itemName,
        i.sku,
        i.category,
        i.unit,
        rr.usage_person_name AS usagePersonName,
        rr.quantity,
        sm.notes AS outboundNotes,
        rr.outbound_at AS outboundAt,
        rr.recovered_at AS recoveredAt,
        rr.recovery_operator_name AS recoveryOperatorName,
        rr.created_at AS createdAt,
        rr.updated_at AS updatedAt
      FROM recycling_records rr
      JOIN items i ON i.id = rr.item_id
      JOIN stock_movements sm ON sm.id = rr.movement_id
      WHERE rr.id = ?
    `,
    )
    .get<RecyclingRecordRow>(id);
  if (!record) throw new AppError(404, "待回收记录不存在");
  return mapRecyclingRecord(record);
}

function requiredText(value: unknown, message: string): string {
  const trimmed = text(value);
  if (!trimmed) throw new AppError(400, message);
  return trimmed;
}

function usernameInput(value: unknown) {
  const username = requiredText(value, "用户名不能为空");
  if (username.length < 2 || username.length > 64)
    throw new AppError(400, "用户名长度必须是 2-64 位");
  if (!/^[A-Za-z0-9._-]+$/.test(username)) {
    throw new AppError(400, "用户名只能包含字母、数字、点、下划线和短横线");
  }
  return username;
}

function displayNameInput(value: unknown) {
  const displayName = requiredText(value, "员工姓名不能为空");
  if (displayName.length > 64)
    throw new AppError(400, "员工姓名不能超过 64 位");
  return displayName;
}

function passwordInput(value: unknown) {
  const password = requiredText(value, "密码不能为空");
  if (password.length < 6 || password.length > 64)
    throw new AppError(400, "密码长度必须是 6-64 位");
  return password;
}

function text(value: unknown): string {
  return String(value ?? "").trim();
}

function booleanInput(value: unknown): boolean {
  return (
    value === true ||
    value === 1 ||
    value === "1" ||
    value === "true" ||
    value === "on"
  );
}

function positiveInteger(value: unknown, message: string): number {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0)
    throw new AppError(400, message);
  return number;
}

function positiveQuantity(value: unknown, message: string): number {
  return decimalToNumber(positiveQuantityDecimal(value, message));
}

function positiveQuantityDecimal(value: unknown, message: string): string {
  const decimal = requiredDecimal(value, message);
  const number = decimalToNumber(decimal);
  if (
    !Number.isFinite(number) ||
    compareDecimals(decimal, "0") <= 0 ||
    decimalScale(decimal) > 3
  ) {
    throw new AppError(400, message);
  }
  return decimal;
}

function requiredDecimal(value: unknown, message: string): string {
  if (typeof value !== "string" && typeof value !== "number")
    throw new AppError(400, message);
  const decimal = canonicalDecimal(value);
  if (decimal === null || !Number.isFinite(decimalToNumber(decimal)))
    throw new AppError(400, message);
  return decimal;
}

function importDecimal(value: string, message: string, positive: boolean) {
  const source = canonicalDecimal(value);
  if (source === null) throw new AppError(400, message);
  const storageValue = roundDecimal(source, 30);
  const comparison = compareDecimals(storageValue, "0");
  if ((positive && comparison <= 0) || (!positive && comparison < 0))
    throw new AppError(400, message);
  if (
    compareDecimals(storageValue, "1000000000000") >= 0 ||
    compareDecimals(storageValue, "-1000000000000") <= 0
  )
    throw new AppError(400, "数值超出系统可保存范围");
  return storageValue;
}

function uniquePositiveIntegers(value: unknown, message: string): number[] {
  if (!Array.isArray(value) || value.length === 0)
    throw new AppError(400, message);
  const ids = value.map((item) => positiveInteger(item, message));
  return [...new Set(ids)];
}

function nonNegativeInteger(value: unknown, message: string): number {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0) throw new AppError(400, message);
  return number;
}

function requiredAmount(value: unknown): number {
  if (value === undefined || value === null || value === "")
    throw new AppError(400, "金额不能为空");
  return optionalAmount(value) ?? 0;
}

function optionalAmount(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0)
    throw new AppError(400, "金额必须是非负数字");
  return Math.round(amount * 100) / 100;
}

function nullableNumber(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : null;
}

function normalizeMovementDate(value: unknown, label: string): string | null {
  const rawValue = text(value);
  if (!rawValue) return null;

  const match = rawValue.match(/^(20\d{2})-(\d{1,2})-(\d{1,2})/);
  if (!match) throw new AppError(400, `${label}格式必须是 YYYY-MM-DD`);

  const [, year, month, day] = match;
  const normalized = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  if (!isValidDateOnly(normalized))
    throw new AppError(400, `${label}格式必须是 YYYY-MM-DD`);
  if (normalized > formatBeijingDate())
    throw new AppError(400, `${label}不能晚于今天`);

  return normalized;
}

function isValidDateOnly(value: string): boolean {
  const match = value.match(/^(20\d{2})-(\d{2})-(\d{2})$/);
  if (!match) return false;

  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return (
    date.getUTCFullYear() === Number(year) &&
    date.getUTCMonth() === Number(month) - 1 &&
    date.getUTCDate() === Number(day)
  );
}
