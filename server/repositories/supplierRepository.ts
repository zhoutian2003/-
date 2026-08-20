import type { AppDatabase } from "../db";
import { AppError } from "../errors";

export type SupplierSource = "purchase" | "other";

const SUPPLIER_NAME_ALIASES = new Map<string, string>();

registerSupplierAliases("重庆明云商贸有限公司", "重庆明云商贸");
registerSupplierAliases("重庆市高新科技产业开发区平增链条经营部");
registerSupplierAliases("浙江英德尔密封件有限公司");
registerSupplierAliases(
  "深圳市中赛智科技有限公司",
  "深圳市中赛智科技有限公司（已付款）",
);
registerSupplierAliases(
  "重庆维荣物资有限公司",
  "重庆维荣物资有限公司（直发合川厂）",
);
registerSupplierAliases(
  "重庆国挚电机有限公司",
  "重庆国挚电机有限公司（重庆隆牌科技有限公司）",
);
registerSupplierAliases("天津市耀华实心轮胎厂", "江津市耀华实心轮胎厂");
registerSupplierAliases("重庆盛东鸿有限公司", "重庆盛东鸿机电设备有限公司");
registerSupplierAliases("德丰磨具厂", "铜梁德丰模具");
registerSupplierAliases("高中民", "高中明");
registerSupplierAliases("重庆龙乾标准件有限公司");
registerSupplierAliases(
  "重庆旺昌机械设备有限公司",
  "重庆旺昌机械设备有限公司（重庆凯之宏机械设备有限公司）",
);

export async function getOrCreateSupplier(
  db: AppDatabase,
  nameValue: string,
  source: SupplierSource,
) {
  const name = canonicalSupplierName(nameValue);
  const existing = await db
    .prepare("SELECT id, source FROM suppliers WHERE name = ?")
    .get<{ id: number; source: SupplierSource }>(name);
  if (existing) {
    await promoteSupplierSource(db, existing.id, existing.source, source);
    return Number(existing.id);
  }

  const result = await db
    .prepare("INSERT IGNORE INTO suppliers (name, source) VALUES (?, ?)")
    .run(name, source);
  if (result.insertId) return result.insertId;

  const row = await db
    .prepare("SELECT id, source FROM suppliers WHERE name = ?")
    .get<{ id: number; source: SupplierSource }>(name);
  if (!row) throw new AppError(500, "供应商保存失败，请重试");
  await promoteSupplierSource(db, row.id, row.source, source);
  return Number(row.id);
}

async function promoteSupplierSource(
  db: AppDatabase,
  supplierId: number,
  currentSource: SupplierSource,
  requestedSource: SupplierSource,
) {
  if (currentSource === "purchase" || requestedSource !== "purchase") return;
  await db
    .prepare("UPDATE suppliers SET source = 'purchase' WHERE id = ?")
    .run(supplierId);
}

export function canonicalSupplierName(value: string) {
  const name = String(value ?? "").trim();
  if (!name) throw new AppError(400, "供应商不能为空");
  if (name.length > 255) throw new AppError(400, "供应商不能超过 255 个字符");
  return SUPPLIER_NAME_ALIASES.get(supplierComparisonKey(name)) ?? name;
}

function registerSupplierAliases(canonicalName: string, ...aliases: string[]) {
  for (const name of [canonicalName, ...aliases]) {
    SUPPLIER_NAME_ALIASES.set(supplierComparisonKey(name), canonicalName);
  }
}

function supplierComparisonKey(value: string) {
  return value.normalize("NFKC").replace(/\s+/gu, "");
}
