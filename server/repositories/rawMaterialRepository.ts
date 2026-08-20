import type {
  RawMaterialReceipt,
  RawMaterialReceiptAudit,
  RawMaterialReceiptFilters,
  RawMaterialReceiptGroup,
  RawMaterialReceiptInput,
  RawMaterialReceiptLine,
  RawMaterialWeightMovement,
  RawMaterialWeightMovementType,
} from "../../shared/contracts";
import type { AuthUser } from "../auth";
import type { AppDatabase } from "../db";
import { AppError } from "../errors";
import { beijingDateToUtcDateTime, utcToBeijing } from "../time";
import {
  canonicalSupplierName,
  getOrCreateSupplier,
} from "./supplierRepository";
import {
  maxRawMaterialWeightScale,
  normalizeRawMaterialWeightScale,
  parseRawMaterialDecimal,
  parseRawMaterialWeight,
  rawMaterialLegacyWeightScale,
  type RawMaterialWeightInput,
} from "../../shared/contracts/weight";

interface RawMaterialReceiptRow {
  id: number | string;
  receiptDate: string;
  vehicleNumber: string;
  documentWeight: number | string;
  documentWeightScale: number | string;
  knownAmount: number | string;
  weighbridgeWeight: number | string;
  weighbridgeWeightScale: number | string;
  weightDifference: number | string;
  weightDifferenceScale: number | string;
  createdByName: string;
  updatedByName: string;
  createdAt: string;
  updatedAt: string;
}

interface RawMaterialReceiptGroupRow {
  id: number | string;
  receiptId: number | string;
  position: number | string;
  name: string;
  supplierName: string;
  documentWeight: number | string;
  documentWeightScale: number | string;
  unitPrice: number | string | null;
  amount: number | string | null;
  weighbridgeWeight: number | string;
  weighbridgeWeightScale: number | string;
  weightDifference: number | string;
  weightDifferenceScale: number | string;
}

interface RawMaterialReceiptLineRow {
  id: number | string;
  groupId: number | string;
  position: number | string;
  specification: string;
  unit: string;
  quantity: number | string;
}

interface RawMaterialReceiptAuditRow {
  id: number | string;
  receiptId: number | string;
  action: "create" | "update";
  beforeJson: string | null;
  afterJson: string;
  changedByName: string;
  changedAt: string;
}

interface RawMaterialWeightMovementRow {
  id: number | string;
  receiptId: number | string | null;
  movementType: RawMaterialWeightMovementType;
  sourceType: string;
  sourceId: number | string | null;
  weightDelta: number | string;
  weightDeltaScale: number | string;
  reversalOfMovementId: number | string | null;
  reason: string;
  operatorName: string;
  occurredAt: string;
  createdAt: string;
}

export interface RawMaterialWeightMovementInput {
  receiptId?: number | null;
  movementType: RawMaterialWeightMovementType;
  sourceType: string;
  sourceId?: number | null;
  weightDelta: RawMaterialWeightInput;
  weightDeltaScale?: number;
  reversalOfMovementId?: number | null;
  reason?: string;
  occurredAt?: string | null;
}

export function calculateRawMaterialReceiptAmounts(
  documentWeightValue: number,
  unitPriceValue: number | null,
  weighbridgeWeightValue: number,
  documentWeightScale = rawMaterialLegacyWeightScale,
  weighbridgeWeightScale = rawMaterialLegacyWeightScale,
) {
  const documentWeight = roundDecimal(documentWeightValue, 6);
  const normalizedDocumentWeightScale =
    normalizeRawMaterialWeightScale(documentWeightScale);
  const unitPrice =
    unitPriceValue === null ? null : roundDecimal(unitPriceValue, 2);
  const weighbridgeWeight = roundDecimal(weighbridgeWeightValue, 6);
  const normalizedWeighbridgeWeightScale = normalizeRawMaterialWeightScale(
    weighbridgeWeightScale,
  );
  const weightDifferenceScale = maxRawMaterialWeightScale([
    normalizedDocumentWeightScale,
    normalizedWeighbridgeWeightScale,
  ]);
  return {
    documentWeight,
    documentWeightScale: normalizedDocumentWeightScale,
    unitPrice,
    amount:
      unitPrice === null ? null : roundDecimal(documentWeight * unitPrice, 2),
    weighbridgeWeight,
    weighbridgeWeightScale: normalizedWeighbridgeWeightScale,
    weightDifference: roundDecimal(weighbridgeWeight - documentWeight, 6),
    weightDifferenceScale,
  };
}

export async function listRawMaterialReceipts(
  db: AppDatabase,
  filters: RawMaterialReceiptFilters = {},
): Promise<RawMaterialReceipt[]> {
  const normalizedFilters = normalizeFilters(filters);
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (normalizedFilters.startDate) {
    conditions.push("receipt_date >= ?");
    params.push(normalizedFilters.startDate);
  }
  if (normalizedFilters.endDate) {
    conditions.push("receipt_date <= ?");
    params.push(normalizedFilters.endDate);
  }
  const rows = await db
    .prepare(
      `${rawMaterialReceiptSelect()}
       ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""}
       ORDER BY receipt_date DESC, id DESC`,
    )
    .all<RawMaterialReceiptRow>(...params);
  return hydrateRawMaterialReceipts(db, rows);
}

export async function createRawMaterialReceipt(
  db: AppDatabase,
  input: RawMaterialReceiptInput,
  user: AuthUser,
): Promise<RawMaterialReceipt> {
  const values = normalizeReceiptInput(input);
  return db.transaction(async (tx) => {
    for (const group of values.groups) {
      await getOrCreateSupplier(tx, group.supplierName, "other");
    }
    const result = await tx
      .prepare(
        `
        INSERT INTO raw_material_receipts (
          receipt_date, vehicle_number, document_weight, document_weight_scale, amount,
          weighbridge_weight, weighbridge_weight_scale, weight_difference, weight_difference_scale,
          created_by_user_id, created_by_name, updated_by_user_id, updated_by_name
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      )
      .run(
        values.receiptDate,
        values.vehicleNumber,
        values.documentWeight,
        values.documentWeightScale,
        values.knownAmount,
        values.weighbridgeWeight,
        values.weighbridgeWeightScale,
        values.weightDifference,
        values.weightDifferenceScale,
        user.id,
        user.displayName,
        user.id,
        user.displayName,
      );
    await insertReceiptGroups(tx, result.insertId, values.groups);
    const receipt = await getRawMaterialReceipt(tx, result.insertId);
    await insertRawMaterialReceiptAudit(
      tx,
      receipt.id,
      "create",
      null,
      receipt,
      user,
    );
    await insertRawMaterialWeightMovement(
      tx,
      {
        receiptId: receipt.id,
        movementType: "inbound",
        sourceType: "raw_material_receipt",
        sourceId: receipt.id,
        weightDelta: receipt.weighbridgeWeight,
        weightDeltaScale: receipt.weighbridgeWeightScale,
        reason: "原材料过磅入库",
        occurredAt: beijingDateToUtcDateTime(receipt.receiptDate),
      },
      user,
    );
    return receipt;
  });
}

export async function updateRawMaterialReceipt(
  db: AppDatabase,
  receiptId: number,
  input: RawMaterialReceiptInput,
  user: AuthUser,
): Promise<RawMaterialReceipt> {
  const id = positiveInteger(receiptId, "原材料记录编号不正确");
  const values = normalizeReceiptInput(input);
  return db.transaction(async (tx) => {
    const before = await getRawMaterialReceipt(tx, id, true);
    validateNestedIds(before, values.groups);
    for (const group of values.groups) {
      await getOrCreateSupplier(tx, group.supplierName, "other");
    }

    await tx
      .prepare(
        `
        UPDATE raw_material_receipts
        SET receipt_date = ?, vehicle_number = ?, document_weight = ?, document_weight_scale = ?, amount = ?,
            weighbridge_weight = ?, weighbridge_weight_scale = ?, weight_difference = ?, weight_difference_scale = ?,
            updated_by_user_id = ?, updated_by_name = ?, updated_at = UTC_TIMESTAMP()
        WHERE id = ?
      `,
      )
      .run(
        values.receiptDate,
        values.vehicleNumber,
        values.documentWeight,
        values.documentWeightScale,
        values.knownAmount,
        values.weighbridgeWeight,
        values.weighbridgeWeightScale,
        values.weightDifference,
        values.weightDifferenceScale,
        user.id,
        user.displayName,
        id,
      );
    await replaceReceiptGroups(tx, before, values.groups);

    const after = await getRawMaterialReceipt(tx, id);
    const auditId = await insertRawMaterialReceiptAudit(
      tx,
      id,
      "update",
      before,
      after,
      user,
    );
    const weightDelta = roundDecimal(
      after.weighbridgeWeight - before.weighbridgeWeight,
      6,
    );
    if (weightDelta !== 0) {
      await insertRawMaterialWeightMovement(
        tx,
        {
          receiptId: id,
          movementType: "adjustment",
          sourceType: "raw_material_receipt_audit",
          sourceId: auditId,
          weightDelta,
          weightDeltaScale: maxRawMaterialWeightScale([
            after.weighbridgeWeightScale,
            before.weighbridgeWeightScale,
          ]),
          reason: "修改原材料过磅重量",
        },
        user,
      );
    }
    return after;
  });
}

export async function listRawMaterialReceiptHistory(
  db: AppDatabase,
  receiptId: number,
): Promise<RawMaterialReceiptAudit[]> {
  const id = positiveInteger(receiptId, "原材料记录编号不正确");
  await getRawMaterialReceipt(db, id);
  const rows = await db
    .prepare(
      `
      SELECT
        id, receipt_id AS receiptId, action,
        before_json AS beforeJson, after_json AS afterJson,
        changed_by_name AS changedByName, changed_at AS changedAt
      FROM raw_material_receipt_audits
      WHERE receipt_id = ?
      ORDER BY changed_at DESC, id DESC
    `,
    )
    .all<RawMaterialReceiptAuditRow>(id);
  return rows.map(mapRawMaterialReceiptAudit);
}

export async function recordRawMaterialWeightMovement(
  db: AppDatabase,
  input: RawMaterialWeightMovementInput,
  user: AuthUser,
): Promise<RawMaterialWeightMovement> {
  return db.transaction((tx) =>
    insertRawMaterialWeightMovement(tx, input, user),
  );
}

export async function reverseRawMaterialWeightMovement(
  db: AppDatabase,
  movementId: number,
  user: AuthUser,
  reason = "原材料重量流水冲正",
): Promise<RawMaterialWeightMovement> {
  const id = positiveInteger(movementId, "原材料重量流水编号不正确");
  return db.transaction(async (tx) => {
    const original = await getRawMaterialWeightMovement(tx, id, true);
    if (original.movementType === "reversal")
      throw new AppError(409, "冲正流水不能再次冲正");
    const existing = await tx
      .prepare(
        "SELECT id FROM raw_material_weight_movements WHERE reversal_of_movement_id = ?",
      )
      .get<{ id: number }>(id);
    if (existing) throw new AppError(409, "该重量流水已经冲正");
    return insertRawMaterialWeightMovement(
      tx,
      {
        receiptId: original.receiptId,
        movementType: "reversal",
        sourceType: "raw_material_weight_reversal",
        sourceId: original.id,
        weightDelta: -original.weightDelta,
        weightDeltaScale: original.weightDeltaScale,
        reversalOfMovementId: original.id,
        reason,
      },
      user,
    );
  });
}

export async function getRawMaterialWeightBalance(db: AppDatabase) {
  const row = await db
    .prepare(
      "SELECT COALESCE(SUM(weight_delta), 0) AS balance FROM raw_material_weight_movements",
    )
    .get<{ balance: number | string }>();
  return roundDecimal(Number(row?.balance ?? 0), 6);
}

async function insertReceiptGroups(
  db: AppDatabase,
  receiptId: number,
  groups: NormalizedReceiptGroup[],
) {
  for (let position = 0; position < groups.length; position += 1) {
    const group = groups[position];
    const result = await db
      .prepare(
        `
        INSERT INTO raw_material_receipt_groups (
          receipt_id, position, name, supplier_name, document_weight, document_weight_scale,
          unit_price, amount, weighbridge_weight, weighbridge_weight_scale,
          weight_difference, weight_difference_scale
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      )
      .run(
        receiptId,
        position,
        group.name,
        group.supplierName,
        group.documentWeight,
        group.documentWeightScale,
        group.unitPrice,
        group.amount,
        group.weighbridgeWeight,
        group.weighbridgeWeightScale,
        group.weightDifference,
        group.weightDifferenceScale,
      );
    await insertReceiptLines(db, result.insertId, group.lines);
  }
}

async function insertReceiptLines(
  db: AppDatabase,
  groupId: number,
  lines: NormalizedReceiptLine[],
) {
  for (let position = 0; position < lines.length; position += 1) {
    const line = lines[position];
    await db
      .prepare(
        `
        INSERT INTO raw_material_receipt_lines (
          group_id, position, specification, unit, quantity
        )
        VALUES (?, ?, ?, ?, ?)
      `,
      )
      .run(groupId, position, line.specification, line.unit, line.quantity);
  }
}

async function replaceReceiptGroups(
  db: AppDatabase,
  before: RawMaterialReceipt,
  groups: NormalizedReceiptGroup[],
) {
  await db
    .prepare(
      "UPDATE raw_material_receipt_groups SET position = position + 1000000 WHERE receipt_id = ?",
    )
    .run(before.id);
  for (const group of before.groups) {
    await db
      .prepare(
        "UPDATE raw_material_receipt_lines SET position = position + 1000000 WHERE group_id = ?",
      )
      .run(group.id);
  }

  const keptGroupIds = new Set<number>();
  for (let position = 0; position < groups.length; position += 1) {
    const group = groups[position];
    let groupId: number;
    if (group.id) {
      groupId = group.id;
      keptGroupIds.add(groupId);
      await db
        .prepare(
          `
          UPDATE raw_material_receipt_groups
          SET position = ?, name = ?, supplier_name = ?, document_weight = ?, document_weight_scale = ?,
              unit_price = ?, amount = ?, weighbridge_weight = ?, weighbridge_weight_scale = ?,
              weight_difference = ?, weight_difference_scale = ?
          WHERE id = ? AND receipt_id = ?
        `,
        )
        .run(
          position,
          group.name,
          group.supplierName,
          group.documentWeight,
          group.documentWeightScale,
          group.unitPrice,
          group.amount,
          group.weighbridgeWeight,
          group.weighbridgeWeightScale,
          group.weightDifference,
          group.weightDifferenceScale,
          groupId,
          before.id,
        );
    } else {
      const result = await db
        .prepare(
          `
          INSERT INTO raw_material_receipt_groups (
            receipt_id, position, name, supplier_name, document_weight, document_weight_scale,
            unit_price, amount, weighbridge_weight, weighbridge_weight_scale,
            weight_difference, weight_difference_scale
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
        )
        .run(
          before.id,
          position,
          group.name,
          group.supplierName,
          group.documentWeight,
          group.documentWeightScale,
          group.unitPrice,
          group.amount,
          group.weighbridgeWeight,
          group.weighbridgeWeightScale,
          group.weightDifference,
          group.weightDifferenceScale,
        );
      groupId = result.insertId;
      keptGroupIds.add(groupId);
    }
    await replaceReceiptLines(db, before, groupId, group.lines);
  }

  for (const existing of before.groups) {
    if (keptGroupIds.has(existing.id)) continue;
    await db
      .prepare("DELETE FROM raw_material_receipt_groups WHERE id = ?")
      .run(existing.id);
  }
}

async function replaceReceiptLines(
  db: AppDatabase,
  before: RawMaterialReceipt,
  groupId: number,
  lines: NormalizedReceiptLine[],
) {
  const existingGroup = before.groups.find((group) => group.id === groupId);
  const keptLineIds = new Set<number>();
  for (let position = 0; position < lines.length; position += 1) {
    const line = lines[position];
    if (line.id) {
      keptLineIds.add(line.id);
      await db
        .prepare(
          `
          UPDATE raw_material_receipt_lines
          SET position = ?, specification = ?, unit = ?, quantity = ?
          WHERE id = ? AND group_id = ?
        `,
        )
        .run(
          position,
          line.specification,
          line.unit,
          line.quantity,
          line.id,
          groupId,
        );
    } else {
      const result = await db
        .prepare(
          `
          INSERT INTO raw_material_receipt_lines (
            group_id, position, specification, unit, quantity
          )
          VALUES (?, ?, ?, ?, ?)
        `,
        )
        .run(groupId, position, line.specification, line.unit, line.quantity);
      keptLineIds.add(result.insertId);
    }
  }

  for (const existing of existingGroup?.lines ?? []) {
    if (keptLineIds.has(existing.id)) continue;
    await db
      .prepare("DELETE FROM raw_material_receipt_lines WHERE id = ?")
      .run(existing.id);
  }
}

function validateNestedIds(
  before: RawMaterialReceipt,
  groups: NormalizedReceiptGroup[],
) {
  const existingGroups = new Map(
    before.groups.map((group) => [group.id, group]),
  );
  const seenGroups = new Set<number>();
  const seenLines = new Set<number>();
  for (const group of groups) {
    if (!group.id) {
      if (group.lines.some((line) => line.id))
        throw new AppError(400, "新增计重组不能引用已有规格明细");
      continue;
    }
    if (seenGroups.has(group.id)) throw new AppError(400, "计重组编号不能重复");
    seenGroups.add(group.id);
    const existing = existingGroups.get(group.id);
    if (!existing) throw new AppError(400, "计重组不属于当前原材料记录");
    const existingLineIds = new Set(existing.lines.map((line) => line.id));
    for (const line of group.lines) {
      if (!line.id) continue;
      if (seenLines.has(line.id))
        throw new AppError(400, "规格明细编号不能重复");
      seenLines.add(line.id);
      if (!existingLineIds.has(line.id))
        throw new AppError(400, "规格明细不属于当前计重组");
    }
  }
}

async function hydrateRawMaterialReceipts(
  db: AppDatabase,
  rows: RawMaterialReceiptRow[],
) {
  if (!rows.length) return [];
  const receiptIds = rows.map((row) => Number(row.id));
  const placeholders = receiptIds.map(() => "?").join(", ");
  const groupRows = await db
    .prepare(
      `${rawMaterialReceiptGroupSelect()}
       WHERE receipt_id IN (${placeholders})
       ORDER BY receipt_id, position, id`,
    )
    .all<RawMaterialReceiptGroupRow>(...receiptIds);
  const groupIds = groupRows.map((row) => Number(row.id));
  const lineRows = groupIds.length
    ? await db
        .prepare(
          `${rawMaterialReceiptLineSelect()}
           WHERE group_id IN (${groupIds.map(() => "?").join(", ")})
           ORDER BY group_id, position, id`,
        )
        .all<RawMaterialReceiptLineRow>(...groupIds)
    : [];

  const linesByGroup = new Map<number, RawMaterialReceiptLine[]>();
  for (const row of lineRows) {
    const groupId = Number(row.groupId);
    const lines = linesByGroup.get(groupId) ?? [];
    lines.push(mapRawMaterialReceiptLine(row));
    linesByGroup.set(groupId, lines);
  }
  const groupsByReceipt = new Map<number, RawMaterialReceiptGroup[]>();
  for (const row of groupRows) {
    const receiptId = Number(row.receiptId);
    const groups = groupsByReceipt.get(receiptId) ?? [];
    groups.push(
      mapRawMaterialReceiptGroup(row, linesByGroup.get(Number(row.id)) ?? []),
    );
    groupsByReceipt.set(receiptId, groups);
  }
  return rows.map((row) =>
    mapRawMaterialReceipt(row, groupsByReceipt.get(Number(row.id)) ?? []),
  );
}

async function getRawMaterialReceipt(
  db: AppDatabase,
  receiptId: number,
  lock = false,
) {
  const row = await db
    .prepare(
      `${rawMaterialReceiptSelect()} WHERE id = ?${lock ? " FOR UPDATE" : ""}`,
    )
    .get<RawMaterialReceiptRow>(receiptId);
  if (!row) throw new AppError(404, "原材料记录不存在");
  return (await hydrateRawMaterialReceipts(db, [row]))[0];
}

async function insertRawMaterialWeightMovement(
  db: AppDatabase,
  input: RawMaterialWeightMovementInput,
  user: AuthUser,
): Promise<RawMaterialWeightMovement> {
  const sourceType = requiredText(input.sourceType, "重量流水来源不能为空", 64);
  const reason = optionalText(input.reason, 255, "原因");
  const parsedWeightDelta = parseRawMaterialDecimal(input.weightDelta);
  const weightDelta = parsedWeightDelta
    ? roundDecimal(parsedWeightDelta.value, 6)
    : Number.NaN;
  const weightDeltaScale = normalizeRawMaterialWeightScale(
    input.weightDeltaScale ?? parsedWeightDelta?.scale,
  );
  if (!Number.isFinite(weightDelta) || weightDelta === 0)
    throw new AppError(400, "重量变化必须是非零数字");
  if (input.movementType === "inbound" && weightDelta <= 0)
    throw new AppError(400, "入库重量必须大于零");
  if (input.movementType === "outbound" && weightDelta >= 0)
    throw new AppError(400, "出货扣减重量必须小于零");
  const occurredAt = input.occurredAt || null;
  const result = await db
    .prepare(
      `
      INSERT INTO raw_material_weight_movements (
        receipt_id, movement_type, source_type, source_id, weight_delta, weight_delta_scale,
        reversal_of_movement_id, reason, operator_user_id, operator_name, occurred_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, UTC_TIMESTAMP()))
    `,
    )
    .run(
      input.receiptId ?? null,
      input.movementType,
      sourceType,
      input.sourceId ?? null,
      weightDelta,
      weightDeltaScale,
      input.reversalOfMovementId ?? null,
      reason,
      user.id,
      user.displayName,
      occurredAt,
    );
  return getRawMaterialWeightMovement(db, result.insertId);
}

async function getRawMaterialWeightMovement(
  db: AppDatabase,
  movementId: number,
  lock = false,
) {
  const row = await db
    .prepare(
      `
      SELECT
        id, receipt_id AS receiptId, movement_type AS movementType,
        source_type AS sourceType, source_id AS sourceId,
        weight_delta AS weightDelta, weight_delta_scale AS weightDeltaScale,
        reversal_of_movement_id AS reversalOfMovementId,
        reason, operator_name AS operatorName,
        occurred_at AS occurredAt, created_at AS createdAt
      FROM raw_material_weight_movements
      WHERE id = ?${lock ? " FOR UPDATE" : ""}
    `,
    )
    .get<RawMaterialWeightMovementRow>(movementId);
  if (!row) throw new AppError(404, "原材料重量流水不存在");
  return mapRawMaterialWeightMovement(row);
}

async function insertRawMaterialReceiptAudit(
  db: AppDatabase,
  receiptId: number,
  action: "create" | "update",
  before: RawMaterialReceipt | null,
  after: RawMaterialReceipt,
  user: AuthUser,
) {
  const result = await db
    .prepare(
      `
      INSERT INTO raw_material_receipt_audits (
        receipt_id, action, before_json, after_json,
        changed_by_user_id, changed_by_name
      )
      VALUES (?, ?, ?, ?, ?, ?)
    `,
    )
    .run(
      receiptId,
      action,
      before ? JSON.stringify(before) : null,
      JSON.stringify(after),
      user.id,
      user.displayName,
    );
  return result.insertId;
}

function rawMaterialReceiptSelect() {
  return `
    SELECT
      id, receipt_date AS receiptDate, vehicle_number AS vehicleNumber,
      document_weight AS documentWeight, amount AS knownAmount,
      document_weight_scale AS documentWeightScale,
      weighbridge_weight AS weighbridgeWeight,
      weighbridge_weight_scale AS weighbridgeWeightScale,
      weight_difference AS weightDifference,
      weight_difference_scale AS weightDifferenceScale,
      created_by_name AS createdByName, updated_by_name AS updatedByName,
      created_at AS createdAt, updated_at AS updatedAt
    FROM raw_material_receipts
  `;
}

function rawMaterialReceiptGroupSelect() {
  return `
    SELECT
      id, receipt_id AS receiptId, position, name,
      supplier_name AS supplierName, document_weight AS documentWeight,
      document_weight_scale AS documentWeightScale,
      unit_price AS unitPrice, amount,
      weighbridge_weight AS weighbridgeWeight,
      weighbridge_weight_scale AS weighbridgeWeightScale,
      weight_difference AS weightDifference,
      weight_difference_scale AS weightDifferenceScale
    FROM raw_material_receipt_groups
  `;
}

function rawMaterialReceiptLineSelect() {
  return `
    SELECT
      id, group_id AS groupId, position, specification, unit, quantity
    FROM raw_material_receipt_lines
  `;
}

function mapRawMaterialReceipt(
  row: RawMaterialReceiptRow,
  groups: RawMaterialReceiptGroup[],
): RawMaterialReceipt {
  const unpricedGroupCount = groups.filter(
    (group) => group.unitPrice === null,
  ).length;
  const knownAmount = Number(row.knownAmount);
  return {
    id: Number(row.id),
    receiptDate: row.receiptDate,
    vehicleNumber: row.vehicleNumber,
    documentWeight: Number(row.documentWeight),
    documentWeightScale: normalizeRawMaterialWeightScale(
      row.documentWeightScale,
    ),
    amount: unpricedGroupCount === 0 ? knownAmount : null,
    knownAmount,
    unpricedGroupCount,
    weighbridgeWeight: Number(row.weighbridgeWeight),
    weighbridgeWeightScale: normalizeRawMaterialWeightScale(
      row.weighbridgeWeightScale,
    ),
    weightDifference: Number(row.weightDifference),
    weightDifferenceScale: normalizeRawMaterialWeightScale(
      row.weightDifferenceScale,
    ),
    groups,
    createdByName: row.createdByName,
    updatedByName: row.updatedByName,
    createdAt: utcToBeijing(row.createdAt) ?? row.createdAt,
    updatedAt: utcToBeijing(row.updatedAt) ?? row.updatedAt,
  };
}

function mapRawMaterialReceiptGroup(
  row: RawMaterialReceiptGroupRow,
  lines: RawMaterialReceiptLine[],
): RawMaterialReceiptGroup {
  return {
    id: Number(row.id),
    receiptId: Number(row.receiptId),
    position: Number(row.position),
    name: row.name,
    supplierName: row.supplierName,
    documentWeight: Number(row.documentWeight),
    documentWeightScale: normalizeRawMaterialWeightScale(
      row.documentWeightScale,
    ),
    unitPrice: row.unitPrice === null ? null : Number(row.unitPrice),
    amount: row.amount === null ? null : Number(row.amount),
    weighbridgeWeight: Number(row.weighbridgeWeight),
    weighbridgeWeightScale: normalizeRawMaterialWeightScale(
      row.weighbridgeWeightScale,
    ),
    weightDifference: Number(row.weightDifference),
    weightDifferenceScale: normalizeRawMaterialWeightScale(
      row.weightDifferenceScale,
    ),
    lines,
  };
}

function mapRawMaterialReceiptLine(
  row: RawMaterialReceiptLineRow,
): RawMaterialReceiptLine {
  return {
    id: Number(row.id),
    groupId: Number(row.groupId),
    position: Number(row.position),
    specification: row.specification,
    unit: row.unit,
    quantity: Number(row.quantity),
  };
}

function mapRawMaterialReceiptAudit(
  row: RawMaterialReceiptAuditRow,
): RawMaterialReceiptAudit {
  return {
    id: Number(row.id),
    receiptId: Number(row.receiptId),
    action: row.action,
    before: parseReceiptSnapshot(row.beforeJson),
    after: parseReceiptSnapshot(row.afterJson) as RawMaterialReceipt,
    changedByName: row.changedByName,
    changedAt: utcToBeijing(row.changedAt) ?? row.changedAt,
  };
}

function mapRawMaterialWeightMovement(
  row: RawMaterialWeightMovementRow,
): RawMaterialWeightMovement {
  return {
    id: Number(row.id),
    receiptId: row.receiptId === null ? null : Number(row.receiptId),
    movementType: row.movementType,
    sourceType: row.sourceType,
    sourceId: row.sourceId === null ? null : Number(row.sourceId),
    weightDelta: Number(row.weightDelta),
    weightDeltaScale: normalizeRawMaterialWeightScale(row.weightDeltaScale),
    reversalOfMovementId:
      row.reversalOfMovementId === null
        ? null
        : Number(row.reversalOfMovementId),
    reason: row.reason,
    operatorName: row.operatorName,
    occurredAt: utcToBeijing(row.occurredAt) ?? row.occurredAt,
    createdAt: utcToBeijing(row.createdAt) ?? row.createdAt,
  };
}

function parseReceiptSnapshot(value: string | null) {
  if (!value) return null;
  try {
    return upgradeLegacySnapshot(JSON.parse(value) as Record<string, unknown>);
  } catch {
    throw new AppError(500, "原材料修改历史数据损坏");
  }
}

function upgradeLegacySnapshot(
  snapshot: Record<string, unknown>,
): RawMaterialReceipt {
  if (Array.isArray(snapshot.groups)) {
    const groups = snapshot.groups.map((group) => {
      const value = group as Record<string, unknown>;
      return {
        ...value,
        documentWeightScale: normalizeRawMaterialWeightScale(
          value.documentWeightScale,
        ),
        weighbridgeWeightScale: normalizeRawMaterialWeightScale(
          value.weighbridgeWeightScale,
        ),
        weightDifferenceScale: normalizeRawMaterialWeightScale(
          value.weightDifferenceScale,
        ),
      };
    });
    return {
      ...(snapshot as unknown as RawMaterialReceipt),
      documentWeightScale: normalizeRawMaterialWeightScale(
        snapshot.documentWeightScale,
      ),
      weighbridgeWeightScale: normalizeRawMaterialWeightScale(
        snapshot.weighbridgeWeightScale,
      ),
      weightDifferenceScale: normalizeRawMaterialWeightScale(
        snapshot.weightDifferenceScale,
      ),
      groups: groups as RawMaterialReceiptGroup[],
    };
  }
  const id = Number(snapshot.id ?? 0);
  const documentWeight = Number(snapshot.documentWeight ?? 0);
  const weighbridgeWeight = Number(snapshot.weighbridgeWeight ?? 0);
  const rawUnitPrice = snapshot.unitPrice;
  const unitPrice =
    rawUnitPrice === null || rawUnitPrice === undefined
      ? null
      : Number(rawUnitPrice);
  const amount = unitPrice === null ? null : Number(snapshot.amount ?? 0);
  const hasGroup = Boolean(String(snapshot.name ?? "").trim());
  const groups: RawMaterialReceiptGroup[] = hasGroup
    ? [
        {
          id: 0,
          receiptId: id,
          position: 0,
          name: String(snapshot.name ?? ""),
          supplierName: String(snapshot.supplierName ?? ""),
          documentWeight,
          documentWeightScale: rawMaterialLegacyWeightScale,
          unitPrice,
          amount,
          weighbridgeWeight,
          weighbridgeWeightScale: rawMaterialLegacyWeightScale,
          weightDifference: Number(snapshot.weightDifference ?? 0),
          weightDifferenceScale: rawMaterialLegacyWeightScale,
          lines: [
            {
              id: 0,
              groupId: 0,
              position: 0,
              specification: String(snapshot.specification ?? ""),
              unit: String(snapshot.unit ?? ""),
              quantity: Number(snapshot.quantity ?? 0),
            },
          ],
        },
      ]
    : [];
  const knownAmount = amount ?? 0;
  return {
    id,
    receiptDate: String(snapshot.receiptDate ?? ""),
    vehicleNumber: String(snapshot.vehicleNumber ?? snapshot.notes ?? ""),
    documentWeight,
    documentWeightScale: rawMaterialLegacyWeightScale,
    amount,
    knownAmount,
    unpricedGroupCount: unitPrice === null && hasGroup ? 1 : 0,
    weighbridgeWeight,
    weighbridgeWeightScale: rawMaterialLegacyWeightScale,
    weightDifference: Number(snapshot.weightDifference ?? 0),
    weightDifferenceScale: rawMaterialLegacyWeightScale,
    groups,
    createdByName: String(snapshot.createdByName ?? ""),
    updatedByName: String(snapshot.updatedByName ?? ""),
    createdAt: String(snapshot.createdAt ?? ""),
    updatedAt: String(snapshot.updatedAt ?? ""),
  };
}

interface NormalizedReceiptLine {
  id?: number;
  specification: string;
  unit: string;
  quantity: number;
}

interface NormalizedReceiptGroup {
  id?: number;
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
  lines: NormalizedReceiptLine[];
}

function normalizeReceiptInput(input: RawMaterialReceiptInput) {
  const receiptDate = normalizeIsoDate(input.receiptDate, "日期");
  const vehicleNumber = requiredText(input.vehicleNumber, "车牌号不能为空", 64);
  if (!Array.isArray(input.groups) || input.groups.length === 0)
    throw new AppError(400, "至少需要一个计重组");
  const groups = input.groups.map(
    (inputGroup, groupIndex): NormalizedReceiptGroup => {
      const name = requiredText(inputGroup.name, "名称不能为空", 255);
      const supplierName = canonicalSupplierName(inputGroup.supplierName);
      const unitPriceValue = inputGroup.unitPrice;
      const unitPrice =
        unitPriceValue === null || unitPriceValue === undefined
          ? null
          : Number(unitPriceValue);
      const documentWeight = parseRawMaterialWeight(inputGroup.documentWeight);
      const weighbridgeWeight = parseRawMaterialWeight(
        inputGroup.weighbridgeWeight,
      );
      if (!documentWeight)
        throw new AppError(
          400,
          `第 ${groupIndex + 1} 个计重组的开单重量必须为大于 0 且最多 6 位小数的数字`,
        );
      if (!weighbridgeWeight)
        throw new AppError(
          400,
          `第 ${groupIndex + 1} 个计重组的过磅重量必须为大于 0 且最多 6 位小数的数字`,
        );
      const calculated = calculateRawMaterialReceiptAmounts(
        documentWeight.value,
        unitPrice,
        weighbridgeWeight.value,
        documentWeight.scale,
        weighbridgeWeight.scale,
      );
      if (
        !Number.isFinite(calculated.documentWeight) ||
        calculated.documentWeight <= 0
      )
        throw new AppError(
          400,
          `第 ${groupIndex + 1} 个计重组的开单重量必须大于零`,
        );
      if (
        calculated.unitPrice !== null &&
        (!Number.isFinite(calculated.unitPrice) || calculated.unitPrice < 0)
      )
        throw new AppError(
          400,
          `第 ${groupIndex + 1} 个计重组的单价必须是非负数字`,
        );
      if (
        !Number.isFinite(calculated.weighbridgeWeight) ||
        calculated.weighbridgeWeight <= 0
      )
        throw new AppError(
          400,
          `第 ${groupIndex + 1} 个计重组的过磅重量必须大于零`,
        );
      if (!Array.isArray(inputGroup.lines) || inputGroup.lines.length === 0)
        throw new AppError(
          400,
          `第 ${groupIndex + 1} 个计重组至少需要一条规格明细`,
        );
      const lines = inputGroup.lines.map((line) => ({
        id: line.id
          ? positiveInteger(line.id, "规格明细编号不正确")
          : undefined,
        specification: requiredText(
          line.specification,
          "型号规格不能为空",
          255,
        ),
        unit: requiredText(line.unit, "单位不能为空", 64),
        quantity: positiveInteger(line.quantity, "数量必须是正整数"),
      }));
      return {
        id: inputGroup.id
          ? positiveInteger(inputGroup.id, "计重组编号不正确")
          : undefined,
        name,
        supplierName,
        ...calculated,
        lines,
      };
    },
  );
  const documentWeight = roundDecimal(
    groups.reduce((sum, group) => sum + group.documentWeight, 0),
    6,
  );
  const documentWeightScale = maxRawMaterialWeightScale(
    groups.map((group) => group.documentWeightScale),
  );
  const knownAmount = roundDecimal(
    groups.reduce((sum, group) => sum + (group.amount ?? 0), 0),
    2,
  );
  const weighbridgeWeight = roundDecimal(
    groups.reduce((sum, group) => sum + group.weighbridgeWeight, 0),
    6,
  );
  const weighbridgeWeightScale = maxRawMaterialWeightScale(
    groups.map((group) => group.weighbridgeWeightScale),
  );
  const weightDifferenceScale = maxRawMaterialWeightScale([
    documentWeightScale,
    weighbridgeWeightScale,
  ]);
  return {
    receiptDate,
    vehicleNumber,
    groups,
    documentWeight,
    documentWeightScale,
    knownAmount,
    weighbridgeWeight,
    weighbridgeWeightScale,
    weightDifference: roundDecimal(weighbridgeWeight - documentWeight, 6),
    weightDifferenceScale,
  };
}

function normalizeFilters(filters: RawMaterialReceiptFilters) {
  const startDate = filters.startDate
    ? normalizeIsoDate(filters.startDate, "开始日期")
    : undefined;
  const endDate = filters.endDate
    ? normalizeIsoDate(filters.endDate, "结束日期")
    : undefined;
  if (startDate && endDate && startDate > endDate)
    throw new AppError(400, "开始日期不能晚于结束日期");
  return { startDate, endDate };
}

function normalizeIsoDate(value: unknown, label: string) {
  const raw = String(value ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw))
    throw new AppError(400, `${label}格式必须为 YYYY-MM-DD`);
  const parsed = new Date(`${raw}T00:00:00.000Z`);
  if (
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== raw
  )
    throw new AppError(400, `${label}不是有效日期`);
  return raw;
}

function positiveInteger(value: unknown, message: string) {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0)
    throw new AppError(400, message);
  return number;
}

function requiredText(value: unknown, message: string, maxLength: number) {
  const result = String(value ?? "").trim();
  if (!result) throw new AppError(400, message);
  if (result.length > maxLength)
    throw new AppError(
      400,
      `${message.replace("不能为空", "")}不能超过 ${maxLength} 个字符`,
    );
  return result;
}

function optionalText(value: unknown, maxLength: number, label = "备注") {
  const result = String(value ?? "").trim();
  if (result.length > maxLength)
    throw new AppError(400, `${label}不能超过 ${maxLength} 个字符`);
  return result;
}

function roundDecimal(value: number, digits: number) {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}
