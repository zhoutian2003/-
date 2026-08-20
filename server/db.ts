import {
  createConnection,
  createPool,
  type Pool,
  type PoolConnection,
  type ResultSetHeader,
  type RowDataPacket,
} from "mysql2/promise";
import { hashPassword } from "./password";

export interface DatabaseConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  connectionLimit: number;
}

export interface RunResult {
  changes: number;
  insertId: number;
}

export interface Statement {
  all<T = Record<string, unknown>>(...params: unknown[]): Promise<T[]>;
  get<T = Record<string, unknown>>(
    ...params: unknown[]
  ): Promise<T | undefined>;
  run(...params: unknown[]): Promise<RunResult>;
}

export interface AppDatabase {
  prepare(sql: string): Statement;
  exec(sql: string, params?: unknown[]): Promise<void>;
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<T[]>;
  transaction<T>(fn: (db: AppDatabase) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

type Executor = Pool | PoolConnection;

export const schemaVersion = "inventory_value_transactions_v2";
export const baselineMigrationId = "001_inventory_value_transactions_v2";
export const productionConsumptionMigrationId =
  "002_production_consumption_without_finished_inventory";
export const rawMaterialsMigrationId = "002_raw_material_weight_ledger";
export const purchaseImportMigrationId = "002_purchase_excel_import";
export const supplierRawMaterialsMigrationId = "003_supplier_raw_materials";
export const purchaseImportPrecisionMigrationId =
  "004_purchase_import_high_precision";
export const rawMaterialWeightPrecisionMigrationId =
  "005_raw_material_weight_precision";
export const purchaseInboundEditMigrationId = "006_purchase_inbound_edit_audit";
const requiredMigrationIds = [
  baselineMigrationId,
  productionConsumptionMigrationId,
  rawMaterialsMigrationId,
  purchaseImportMigrationId,
  supplierRawMaterialsMigrationId,
  purchaseImportPrecisionMigrationId,
  rawMaterialWeightPrecisionMigrationId,
  purchaseInboundEditMigrationId,
];

export interface DatabaseMigrationStatus {
  schemaVersion: string | null;
  appliedMigrations: string[];
  pendingMigrations: string[];
  ready: boolean;
}

export const departmentSeeds = [
  { code: "warehouse", name: "库房", isWarehouse: true },
  { code: "diangong", name: "电工组", isWarehouse: false },
  { code: "yeya", name: "液压组", isWarehouse: false },
  { code: "xingzou", name: "行走组", isWarehouse: false },
  { code: "buliao", name: "布料组", isWarehouse: false },
  { code: "qita", name: "其他", isWarehouse: false },
] as const;

const defaultItemCategories = [
  "工具类",
  "耗材类",
  "气体类",
  "焊材类",
  "劳保类",
  "喷漆类",
  "电器类",
  "液压类",
  "行走类",
  "五金螺栓类",
  "设备配件类",
  "油类",
  "办公类",
  "维修类",
  "加工类",
  "厨房生活类",
  "成品类",
];

export async function openDatabase(
  overrides: Partial<DatabaseConfig> = {},
): Promise<AppDatabase> {
  const db = await openDatabaseForMaintenance(overrides);
  try {
    await initSchema(db);
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}

export async function openDatabaseForMaintenance(
  overrides: Partial<DatabaseConfig> = {},
): Promise<AppDatabase> {
  const config = getDatabaseConfig(overrides);
  await ensureDatabase(config);

  const pool = createPool({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    database: config.database,
    waitForConnections: true,
    connectionLimit: config.connectionLimit,
    charset: "utf8mb4",
    dateStrings: true,
    decimalNumbers: true,
    multipleStatements: true,
    timezone: "Z",
  });

  return new MysqlDatabase(pool, pool);
}

export function getDatabaseConfig(
  overrides: Partial<DatabaseConfig> = {},
): DatabaseConfig {
  return {
    host: overrides.host ?? process.env.MYSQL_HOST ?? "127.0.0.1",
    port: overrides.port ?? numberEnv("MYSQL_PORT", 3306),
    user: overrides.user ?? process.env.MYSQL_USER ?? "root",
    password: overrides.password ?? process.env.MYSQL_PASSWORD ?? "123456",
    database:
      overrides.database ?? process.env.MYSQL_DATABASE ?? "warehouse_demo",
    connectionLimit:
      overrides.connectionLimit ?? numberEnv("MYSQL_CONNECTION_LIMIT", 10),
  };
}

export async function initSchema(db: AppDatabase): Promise<void> {
  const hasSettings = await tableExists(db, "app_settings");
  const hasMigrations = await tableExists(db, "schema_migrations");

  if (!hasSettings && !hasMigrations) {
    await migrateDatabase(db);
    return;
  }

  const status = await checkDatabase(db);
  if (!status.ready) {
    throw new Error(
      `数据库尚未完成显式迁移（当前版本：${status.schemaVersion ?? "未知"}；待执行：${status.pendingMigrations.join(", ")}）。请先运行 npm run db:migrate。`,
    );
  }

  await seedReferenceData(db);
}

export async function migrateDatabase(
  db: AppDatabase,
): Promise<DatabaseMigrationStatus> {
  const hasSettings = await tableExists(db, "app_settings");
  if (hasSettings) {
    const currentVersion = await getCurrentSchemaVersion(db);
    if (currentVersion && currentVersion !== schemaVersion) {
      throw new Error(
        `不支持从未知数据库版本 ${currentVersion} 自动迁移，请先人工核对数据库结构。`,
      );
    }
  }

  await ensureMigrationMetadata(db);
  const applied = await listAppliedMigrations(db);
  const needsBaseline = !applied.includes(baselineMigrationId);
  if (needsBaseline) {
    await createSchema(db);
  }
  await ensureCompatibleSchema(db);
  if (needsBaseline) {
    await seedReferenceData(db);
    await setSchemaVersion(db);
  }
  for (const migrationId of requiredMigrationIds) {
    if (applied.includes(migrationId)) continue;
    await db
      .prepare("INSERT INTO schema_migrations (migration_id) VALUES (?)")
      .run(migrationId);
  }

  return checkDatabase(db);
}

export async function checkDatabase(
  db: AppDatabase,
): Promise<DatabaseMigrationStatus> {
  const hasSettings = await tableExists(db, "app_settings");
  const hasMigrations = await tableExists(db, "schema_migrations");
  const currentVersion = hasSettings ? await getCurrentSchemaVersion(db) : null;
  const appliedMigrations = hasMigrations
    ? await listAppliedMigrations(db)
    : [];
  const pendingMigrations = requiredMigrationIds.filter(
    (migrationId) => !appliedMigrations.includes(migrationId),
  );

  return {
    schemaVersion: currentVersion,
    appliedMigrations,
    pendingMigrations,
    ready: currentVersion === schemaVersion && pendingMigrations.length === 0,
  };
}

export async function cleanupLegacyInboundDraftSchema(
  db: AppDatabase,
): Promise<void> {
  const status = await checkDatabase(db);
  if (!status.ready)
    throw new Error("数据库未处于可维护状态，请先运行 npm run db:migrate。 ");
  await dropInboundDraftSchema(db);
}

async function ensureMigrationMetadata(db: AppDatabase) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      setting_key VARCHAR(255) NOT NULL,
      setting_value VARCHAR(1000) NOT NULL DEFAULT '',
      updated_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (setting_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS schema_migrations (
      migration_id VARCHAR(255) NOT NULL,
      applied_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (migration_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
}

async function getCurrentSchemaVersion(
  db: AppDatabase,
): Promise<string | null> {
  const row = await db
    .prepare(
      "SELECT setting_value FROM app_settings WHERE setting_key = 'schema_version'",
    )
    .get<{ setting_value: string }>();
  return row?.setting_value ?? null;
}

async function listAppliedMigrations(db: AppDatabase): Promise<string[]> {
  const rows = await db.query<{ migration_id: string }>(
    "SELECT migration_id FROM schema_migrations ORDER BY migration_id",
  );
  return rows.map((row) => row.migration_id);
}

export async function databaseIsEmpty(db: AppDatabase): Promise<boolean> {
  const tables = [
    "items",
    "suppliers",
    "usage_people",
    "stock_movements",
    "purchase_import_batches",
    "purchase_import_rows",
    "purchase_inbound_audits",
    "recycling_records",
    "product_outbounds",
    "product_outbound_components",
    "finished_good_usage_inventory",
    "finished_goods",
    "finished_good_movements",
    "shipments",
    "shipment_lines",
    "raw_material_receipts",
    "raw_material_receipt_groups",
    "raw_material_receipt_lines",
    "raw_material_receipt_audits",
    "raw_material_weight_movements",
  ];
  for (const table of tables) {
    if (!(await tableExists(db, table))) continue;
    const [row] = await db.query<{ count: number }>(
      `SELECT COUNT(*) AS count FROM ${quoteIdentifier(table)}`,
    );
    if (Number(row.count) > 0) return false;
  }
  return true;
}

export function quoteIdentifier(identifier: string): string {
  if (!/^[A-Za-z0-9_]+$/.test(identifier)) {
    throw new Error(`Invalid MySQL identifier: ${identifier}`);
  }
  return `\`${identifier}\``;
}

async function setSchemaVersion(db: AppDatabase) {
  await db
    .prepare(
      `
      INSERT INTO app_settings (setting_key, setting_value)
      VALUES ('schema_version', ?)
      ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_at = UTC_TIMESTAMP()
    `,
    )
    .run(schemaVersion);
}

async function createSchema(db: AppDatabase) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS departments (
      id INT NOT NULL AUTO_INCREMENT,
      code VARCHAR(64) NOT NULL,
      name VARCHAR(255) NOT NULL,
      is_warehouse TINYINT(1) NOT NULL DEFAULT 0,
      created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      updated_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (id),
      UNIQUE KEY uq_departments_code (code),
      UNIQUE KEY uq_departments_name (name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS users (
      id INT NOT NULL AUTO_INCREMENT,
      username VARCHAR(255) NOT NULL,
      password_hash VARCHAR(255) NOT NULL,
      display_name VARCHAR(255) NOT NULL,
      role VARCHAR(16) NOT NULL,
      department_id INT NULL,
      active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      updated_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (id),
      UNIQUE KEY uq_users_username (username),
      KEY idx_users_department_id (department_id),
      CONSTRAINT fk_users_department_id FOREIGN KEY (department_id) REFERENCES departments(id),
      CONSTRAINT chk_users_role CHECK (role IN ('boss', 'staff'))
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS item_categories (
      id INT NOT NULL AUTO_INCREMENT,
      name VARCHAR(255) NOT NULL,
      created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      updated_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (id),
      UNIQUE KEY uq_item_categories_name (name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS items (
      id INT NOT NULL AUTO_INCREMENT,
      department_id INT NOT NULL,
      name VARCHAR(255) NOT NULL,
      sku VARCHAR(255) NOT NULL DEFAULT '',
      category VARCHAR(255) NOT NULL DEFAULT '',
      unit VARCHAR(64) NOT NULL DEFAULT '',
      identity_key VARBINARY(32) GENERATED ALWAYS AS (
        UNHEX(SHA2(CONCAT(
          department_id, '#',
          CHAR_LENGTH(category), '#', category, '#',
          CHAR_LENGTH(name), '#', name, '#',
          CHAR_LENGTH(sku), '#', sku, '#',
          CHAR_LENGTH(unit), '#', unit
        ), 256))
      ) STORED,
      min_stock INT NOT NULL DEFAULT 0,
      requires_recycling TINYINT(1) NOT NULL DEFAULT 0,
      notes VARCHAR(1000) NOT NULL DEFAULT '',
      created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      updated_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      deleted_at DATETIME NULL,
      PRIMARY KEY (id),
      KEY idx_items_department_id (department_id),
      UNIQUE KEY uq_items_department_category_name_sku_unit (identity_key),
      CONSTRAINT fk_items_department_id FOREIGN KEY (department_id) REFERENCES departments(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS suppliers (
      id INT NOT NULL AUTO_INCREMENT,
      name VARCHAR(255) NOT NULL,
      source VARCHAR(16) NOT NULL,
      notes VARCHAR(1000) NOT NULL DEFAULT '',
      created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      updated_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (id),
      UNIQUE KEY uq_suppliers_name (name),
      CONSTRAINT chk_suppliers_source CHECK (source IN ('purchase', 'other'))
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS usage_people (
      id INT NOT NULL AUTO_INCREMENT,
      name VARCHAR(255) NOT NULL,
      created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      updated_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (id),
      UNIQUE KEY uq_usage_people_name (name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS inventory_transactions (
      id INT NOT NULL AUTO_INCREMENT,
      business_type VARCHAR(32) NOT NULL,
      value_scope VARCHAR(16) NOT NULL,
      occurred_at DATETIME NOT NULL,
      notes VARCHAR(1000) NOT NULL DEFAULT '',
      operator_user_id INT NULL,
      operator_name VARCHAR(255) NOT NULL DEFAULT '',
      created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (id),
      KEY idx_inventory_transactions_business_type (business_type),
      KEY idx_inventory_transactions_value_scope (value_scope),
      KEY idx_inventory_transactions_occurred_at (occurred_at),
      KEY idx_inventory_transactions_operator_user_id (operator_user_id),
      CONSTRAINT fk_inventory_transactions_operator_user_id FOREIGN KEY (operator_user_id) REFERENCES users(id),
      CONSTRAINT chk_inventory_transactions_business_type CHECK (
        business_type IN ('purchase', 'transfer', 'production', 'consume', 'shipment', 'recovery', 'scrap', 'adjustment')
      ),
      CONSTRAINT chk_inventory_transactions_value_scope CHECK (
        value_scope IN ('external_in', 'internal', 'external_out', 'adjustment')
      )
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS stock_movements (
      id INT NOT NULL AUTO_INCREMENT,
      transaction_id INT NULL,
      department_id INT NOT NULL,
      related_department_id INT NULL,
      item_id INT NOT NULL,
      supplier_id INT NULL,
      movement_type VARCHAR(16) NOT NULL,
      flow_type VARCHAR(32) NOT NULL,
      source_type VARCHAR(16) NOT NULL,
      quantity_delta DECIMAL(42,30) NOT NULL,
      external_order_no VARCHAR(255) NULL,
      amount DECIMAL(42,30) NULL,
      reason VARCHAR(255) NOT NULL DEFAULT '',
      notes VARCHAR(1000) NOT NULL DEFAULT '',
      operator_user_id INT NULL,
      operator_name VARCHAR(255) NOT NULL DEFAULT '',
      raw_text LONGTEXT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (id),
      KEY idx_stock_movements_transaction_id (transaction_id),
      KEY idx_stock_movements_department_item (department_id, item_id),
      KEY idx_stock_movements_related_department_id (related_department_id),
      KEY idx_stock_movements_item_id (item_id),
      KEY idx_stock_movements_supplier_id (supplier_id),
      KEY idx_stock_movements_operator_user_id (operator_user_id),
      KEY idx_stock_movements_created_at (created_at),
      CONSTRAINT fk_stock_movements_transaction_id FOREIGN KEY (transaction_id) REFERENCES inventory_transactions(id),
      CONSTRAINT fk_stock_movements_department_id FOREIGN KEY (department_id) REFERENCES departments(id),
      CONSTRAINT fk_stock_movements_related_department_id FOREIGN KEY (related_department_id) REFERENCES departments(id),
      CONSTRAINT fk_stock_movements_item_id FOREIGN KEY (item_id) REFERENCES items(id),
      CONSTRAINT fk_stock_movements_supplier_id FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
      CONSTRAINT fk_stock_movements_operator_user_id FOREIGN KEY (operator_user_id) REFERENCES users(id),
      CONSTRAINT chk_stock_movements_movement_type CHECK (movement_type IN ('inbound', 'outbound', 'adjustment')),
      CONSTRAINT chk_stock_movements_source_type CHECK (source_type IN ('purchase', 'other'))
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS recycling_records (
      id INT NOT NULL AUTO_INCREMENT,
      item_id INT NOT NULL,
      movement_id INT NOT NULL,
      usage_person_name VARCHAR(255) NOT NULL,
      quantity DECIMAL(42,30) NOT NULL,
      outbound_at DATETIME NOT NULL,
      recovered_at DATETIME NULL,
      recovery_operator_name VARCHAR(255) NOT NULL DEFAULT '',
      recovery_recorded_at DATETIME(6) NULL,
      created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      updated_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (id),
      KEY idx_recycling_records_movement_id (movement_id),
      KEY idx_recycling_records_item_id (item_id),
      KEY idx_recycling_records_recovered_at (recovered_at),
      KEY idx_recycling_records_recovery_recorded_at (recovery_recorded_at),
      KEY idx_recycling_records_outbound_at (outbound_at),
      CONSTRAINT fk_recycling_records_item_id FOREIGN KEY (item_id) REFERENCES items(id),
      CONSTRAINT fk_recycling_records_movement_id FOREIGN KEY (movement_id) REFERENCES stock_movements(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS finished_goods (
      id INT NOT NULL AUTO_INCREMENT,
      product_name VARCHAR(255) NOT NULL,
      project_name VARCHAR(255) NOT NULL DEFAULT '',
      usage_inventory_key VARCHAR(64) NOT NULL DEFAULT '',
      usage_inventory_summary VARCHAR(2000) NOT NULL DEFAULT '',
      unit VARCHAR(64) NOT NULL DEFAULT '件',
      notes VARCHAR(1000) NOT NULL DEFAULT '',
      archived_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      updated_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (id),
      UNIQUE KEY uq_finished_goods_product_project_usage_inventory (product_name, project_name, usage_inventory_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS finished_good_usage_inventory (
      id INT NOT NULL AUTO_INCREMENT,
      finished_good_id INT NOT NULL,
      item_id INT NOT NULL,
      category VARCHAR(255) NOT NULL DEFAULT '',
      item_name VARCHAR(255) NOT NULL,
      sku VARCHAR(255) NOT NULL DEFAULT '',
      unit VARCHAR(64) NOT NULL DEFAULT '',
      quantity_per_unit DOUBLE NOT NULL,
      sort_order INT NOT NULL DEFAULT 0,
      PRIMARY KEY (id),
      KEY idx_finished_good_usage_inventory_finished_good_id (finished_good_id),
      KEY idx_finished_good_usage_inventory_item_id (item_id),
      CONSTRAINT fk_finished_good_usage_inventory_finished_good_id FOREIGN KEY (finished_good_id) REFERENCES finished_goods(id),
      CONSTRAINT fk_finished_good_usage_inventory_item_id FOREIGN KEY (item_id) REFERENCES items(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS product_outbounds (
      id INT NOT NULL AUTO_INCREMENT,
      finished_good_id INT NULL,
      product_name VARCHAR(255) NOT NULL,
      project_name VARCHAR(255) NOT NULL,
      source_department_id INT NOT NULL,
      target_department_id INT NULL,
      finished_quantity INT NOT NULL DEFAULT 1,
      notes VARCHAR(1000) NOT NULL DEFAULT '',
      outbound_at DATETIME NOT NULL,
      operator_user_id INT NULL,
      created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (id),
      KEY idx_product_outbounds_finished_good_id (finished_good_id),
      KEY idx_product_outbounds_source_department_id (source_department_id),
      KEY idx_product_outbounds_target_department_id (target_department_id),
      KEY idx_product_outbounds_operator_user_id (operator_user_id),
      KEY idx_product_outbounds_outbound_at (outbound_at),
      KEY idx_product_outbounds_product_name (product_name),
      KEY idx_product_outbounds_project_name (project_name),
      CONSTRAINT fk_product_outbounds_finished_good_id FOREIGN KEY (finished_good_id) REFERENCES finished_goods(id),
      CONSTRAINT fk_product_outbounds_source_department_id FOREIGN KEY (source_department_id) REFERENCES departments(id),
      CONSTRAINT fk_product_outbounds_target_department_id FOREIGN KEY (target_department_id) REFERENCES departments(id),
      CONSTRAINT fk_product_outbounds_operator_user_id FOREIGN KEY (operator_user_id) REFERENCES users(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS product_outbound_components (
      id INT NOT NULL AUTO_INCREMENT,
      product_outbound_id INT NOT NULL,
      item_id INT NOT NULL,
      movement_id INT NOT NULL,
      quantity DECIMAL(42,30) NOT NULL,
      PRIMARY KEY (id),
      KEY idx_product_outbound_components_outbound_id (product_outbound_id),
      KEY idx_product_outbound_components_item_id (item_id),
      KEY idx_product_outbound_components_movement_id (movement_id),
      CONSTRAINT fk_product_outbound_components_outbound_id FOREIGN KEY (product_outbound_id) REFERENCES product_outbounds(id),
      CONSTRAINT fk_product_outbound_components_item_id FOREIGN KEY (item_id) REFERENCES items(id),
      CONSTRAINT fk_product_outbound_components_movement_id FOREIGN KEY (movement_id) REFERENCES stock_movements(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS finished_good_movements (
      id INT NOT NULL AUTO_INCREMENT,
      transaction_id INT NULL,
      department_id INT NOT NULL,
      related_department_id INT NULL,
      finished_good_id INT NOT NULL,
      product_outbound_id INT NULL,
      shipment_id INT NULL,
      movement_type VARCHAR(16) NOT NULL,
      flow_type VARCHAR(32) NOT NULL,
      quantity_delta INT NOT NULL,
      amount DECIMAL(18,6) NULL,
      reason VARCHAR(255) NOT NULL DEFAULT '',
      notes VARCHAR(1000) NOT NULL DEFAULT '',
      operator_user_id INT NULL,
      operator_name VARCHAR(255) NOT NULL DEFAULT '',
      created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (id),
      KEY idx_finished_good_movements_transaction_id (transaction_id),
      KEY idx_finished_good_movements_department_good (department_id, finished_good_id),
      KEY idx_finished_good_movements_related_department_id (related_department_id),
      KEY idx_finished_good_movements_finished_good_id (finished_good_id),
      KEY idx_finished_good_movements_product_outbound_id (product_outbound_id),
      KEY idx_finished_good_movements_shipment_id (shipment_id),
      KEY idx_finished_good_movements_operator_user_id (operator_user_id),
      KEY idx_finished_good_movements_created_at (created_at),
      CONSTRAINT fk_finished_good_movements_transaction_id FOREIGN KEY (transaction_id) REFERENCES inventory_transactions(id),
      CONSTRAINT fk_finished_good_movements_department_id FOREIGN KEY (department_id) REFERENCES departments(id),
      CONSTRAINT fk_finished_good_movements_related_department_id FOREIGN KEY (related_department_id) REFERENCES departments(id),
      CONSTRAINT fk_finished_good_movements_finished_good_id FOREIGN KEY (finished_good_id) REFERENCES finished_goods(id),
      CONSTRAINT fk_finished_good_movements_product_outbound_id FOREIGN KEY (product_outbound_id) REFERENCES product_outbounds(id),
      CONSTRAINT fk_finished_good_movements_operator_user_id FOREIGN KEY (operator_user_id) REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_finished_good_movements_movement_type CHECK (movement_type IN ('inbound', 'outbound', 'adjustment'))
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS shipments (
      id INT NOT NULL AUTO_INCREMENT,
      carrier_date DATETIME NULL,
      receiver_company VARCHAR(255) NOT NULL DEFAULT '',
      receiver_name VARCHAR(255) NOT NULL DEFAULT '',
      receiver_phone VARCHAR(255) NOT NULL DEFAULT '',
      origin_location VARCHAR(255) NOT NULL DEFAULT '',
      destination_location VARCHAR(255) NOT NULL DEFAULT '',
      plate_number VARCHAR(255) NOT NULL DEFAULT '',
      freight_amount DECIMAL(18,6) NULL,
      invoice_service_fee DECIMAL(18,6) NULL,
      fuel_card_payment DECIMAL(18,6) NULL,
      cash_payment DECIMAL(18,6) NULL,
      platform_payment DECIMAL(18,6) NULL,
      notes VARCHAR(1000) NOT NULL DEFAULT '',
      carrier_name VARCHAR(255) NOT NULL DEFAULT '',
      carrier_phone VARCHAR(255) NOT NULL DEFAULT '',
      vehicle_type VARCHAR(255) NOT NULL DEFAULT '',
      operator_user_id INT NULL,
      operator_name VARCHAR(255) NOT NULL DEFAULT '',
      created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (id),
      KEY idx_shipments_carrier_date (carrier_date),
      KEY idx_shipments_operator_user_id (operator_user_id),
      KEY idx_shipments_created_at (created_at),
      CONSTRAINT fk_shipments_operator_user_id FOREIGN KEY (operator_user_id) REFERENCES users(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS shipment_lines (
      id INT NOT NULL AUTO_INCREMENT,
      shipment_id INT NOT NULL,
      line_type VARCHAR(16) NOT NULL,
      finished_good_id INT NULL,
      finished_good_movement_id INT NULL,
      item_id INT NULL,
      stock_movement_id INT NULL,
      quantity INT NOT NULL,
      PRIMARY KEY (id),
      KEY idx_shipment_lines_shipment_id (shipment_id),
      KEY idx_shipment_lines_line_type (line_type),
      KEY idx_shipment_lines_finished_good_id (finished_good_id),
      KEY idx_shipment_lines_finished_good_movement_id (finished_good_movement_id),
      KEY idx_shipment_lines_item_id (item_id),
      KEY idx_shipment_lines_stock_movement_id (stock_movement_id),
      CONSTRAINT fk_shipment_lines_shipment_id FOREIGN KEY (shipment_id) REFERENCES shipments(id),
      CONSTRAINT fk_shipment_lines_finished_good_id FOREIGN KEY (finished_good_id) REFERENCES finished_goods(id),
      CONSTRAINT fk_shipment_lines_finished_good_movement_id FOREIGN KEY (finished_good_movement_id) REFERENCES finished_good_movements(id),
      CONSTRAINT fk_shipment_lines_item_id FOREIGN KEY (item_id) REFERENCES items(id),
      CONSTRAINT fk_shipment_lines_stock_movement_id FOREIGN KEY (stock_movement_id) REFERENCES stock_movements(id),
      CONSTRAINT chk_shipment_lines_line_type CHECK (line_type IN ('finished_good', 'inventory'))
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
}

async function ensureCompatibleSchema(db: AppDatabase) {
  await ensureRawMaterialSchema(db);
  await ensurePurchaseImportSchema(db);
  await ensurePurchaseInboundAuditSchema(db);
  await ensureColumn(
    db,
    "finished_goods",
    "archived_at",
    "archived_at DATETIME NULL",
  );
  await ensureColumn(
    db,
    "finished_good_movements",
    "amount",
    "amount DECIMAL(18,6) NULL",
  );
  await ensureInventoryTransactionSchema(db);
  await ensurePurchaseImportPrecisionSchema(db);
  await ensureMoneyColumnTypes(db);
  await backfillConsumeMovementAmounts(db);
  await migrateFinishedGoodIdentity(db);
  await migrateInventorySourceTypes(db);
  await backfillRawMaterialSuppliers(db);
  await ensureShipmentLineSchema(db);
  await ensureProductOutboundDraftSchema(db);
  await ensureOutboundQuantityPrecisionSchema(db);
  await ensureProductionRecordCompatibility(db);
}

async function ensurePurchaseInboundAuditSchema(db: AppDatabase) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS purchase_inbound_audits (
      id INT NOT NULL AUTO_INCREMENT,
      movement_id INT NOT NULL,
      action VARCHAR(16) NOT NULL,
      before_json LONGTEXT NULL,
      after_json LONGTEXT NOT NULL,
      change_reason VARCHAR(1000) NOT NULL DEFAULT '',
      changed_by_user_id INT NULL,
      changed_by_name VARCHAR(255) NOT NULL DEFAULT '',
      changed_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (id),
      KEY idx_purchase_inbound_audits_movement (movement_id, changed_at),
      KEY idx_purchase_inbound_audits_user (changed_by_user_id),
      CONSTRAINT fk_purchase_inbound_audits_movement FOREIGN KEY (movement_id) REFERENCES stock_movements(id),
      CONSTRAINT fk_purchase_inbound_audits_user FOREIGN KEY (changed_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_purchase_inbound_audits_action CHECK (action IN ('create', 'update'))
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
  await db.exec(`
    INSERT INTO purchase_inbound_audits (
      movement_id, action, before_json, after_json, change_reason,
      changed_by_user_id, changed_by_name, changed_at
    )
    SELECT
      sm.id,
      'create',
      NULL,
      JSON_OBJECT(
        'id', sm.id,
        'itemId', sm.item_id,
        'purchasedAt', DATE_FORMAT(DATE_ADD(sm.created_at, INTERVAL 8 HOUR), '%Y-%m-%d %H:%i:%s'),
        'category', i.category,
        'itemName', i.name,
        'sku', i.sku,
        'unit', i.unit,
        'requiresRecycling', i.requires_recycling,
        'quantity', COALESCE(CAST(NULLIF(pir.source_quantity, '') AS DECIMAL(42,30)), sm.quantity_delta),
        'unitPrice', COALESCE(
          CAST(NULLIF(pir.source_unit_price, '') AS DECIMAL(42,30)),
          CAST(
            JSON_UNQUOTE(
              JSON_EXTRACT(
                CASE WHEN JSON_VALID(sm.raw_text) THEN sm.raw_text ELSE '{}' END,
                '$.unitPrice'
              )
            ) AS DECIMAL(42,30)
          ),
          sm.amount / NULLIF(sm.quantity_delta, 0)
        ),
        'amount', COALESCE(CAST(NULLIF(pir.source_total_amount, '') AS DECIMAL(42,30)), sm.amount),
        'supplierName', s.name,
        'notes', sm.notes
      ),
      '',
      COALESCE(pib.operator_user_id, sm.operator_user_id),
      COALESCE(NULLIF(pib.operator_name, ''), NULLIF(sm.operator_name, ''), ''),
      COALESCE(pib.created_at, transactions.created_at, sm.created_at)
    FROM stock_movements sm
    JOIN items i ON i.id = sm.item_id
    LEFT JOIN suppliers s ON s.id = sm.supplier_id
    LEFT JOIN inventory_transactions transactions ON transactions.id = sm.transaction_id
    LEFT JOIN purchase_import_rows pir ON pir.movement_id = sm.id
    LEFT JOIN purchase_import_batches pib ON pib.id = pir.batch_id
    WHERE sm.movement_type = 'inbound'
      AND sm.flow_type = 'manual_inbound'
      AND sm.source_type = 'purchase'
      AND NOT EXISTS (
        SELECT 1
        FROM purchase_inbound_audits existing
        WHERE existing.movement_id = sm.id AND existing.action = 'create'
      );
  `);
}

async function ensurePurchaseImportSchema(db: AppDatabase) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS purchase_import_batches (
      id INT NOT NULL AUTO_INCREMENT,
      fingerprint CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      original_filename VARCHAR(255) NOT NULL,
      sheet_name VARCHAR(255) NOT NULL,
      row_count INT NOT NULL,
      total_quantity DECIMAL(46,30) NOT NULL,
      total_amount DECIMAL(46,30) NOT NULL,
      operator_user_id INT NULL,
      operator_name VARCHAR(255) NOT NULL DEFAULT '',
      created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (id),
      UNIQUE KEY uq_purchase_import_batches_fingerprint (fingerprint),
      KEY idx_purchase_import_batches_operator_user_id (operator_user_id),
      KEY idx_purchase_import_batches_created_at (created_at),
      CONSTRAINT fk_purchase_import_batches_operator_user_id FOREIGN KEY (operator_user_id) REFERENCES users(id),
      CONSTRAINT chk_purchase_import_batches_row_count CHECK (row_count > 0),
      CONSTRAINT chk_purchase_import_batches_total_quantity CHECK (total_quantity > 0),
      CONSTRAINT chk_purchase_import_batches_total_amount CHECK (total_amount >= 0)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS purchase_import_rows (
      batch_id INT NOT NULL,
      source_row_number INT NOT NULL,
      movement_id INT NOT NULL,
      source_quantity VARCHAR(512) NULL,
      source_unit_price VARCHAR(512) NULL,
      source_total_amount VARCHAR(512) NULL,
      PRIMARY KEY (batch_id, source_row_number),
      UNIQUE KEY uq_purchase_import_rows_movement_id (movement_id),
      CONSTRAINT fk_purchase_import_rows_batch_id FOREIGN KEY (batch_id) REFERENCES purchase_import_batches(id),
      CONSTRAINT fk_purchase_import_rows_movement_id FOREIGN KEY (movement_id) REFERENCES stock_movements(id),
      CONSTRAINT chk_purchase_import_rows_source_row_number CHECK (source_row_number > 1)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
}

async function ensurePurchaseImportPrecisionSchema(db: AppDatabase) {
  await ensureDecimalColumn(
    db,
    "stock_movements",
    "quantity_delta",
    42,
    30,
    false,
  );
  await ensureDecimalColumn(db, "stock_movements", "amount", 42, 30, true);
  await ensureDecimalColumn(
    db,
    "purchase_import_batches",
    "total_quantity",
    46,
    30,
    false,
  );
  await ensureDecimalColumn(
    db,
    "purchase_import_batches",
    "total_amount",
    46,
    30,
    false,
  );
  await ensureColumn(
    db,
    "purchase_import_rows",
    "source_quantity",
    "source_quantity VARCHAR(512) NULL",
  );
  await ensureColumn(
    db,
    "purchase_import_rows",
    "source_unit_price",
    "source_unit_price VARCHAR(512) NULL",
  );
  await ensureColumn(
    db,
    "purchase_import_rows",
    "source_total_amount",
    "source_total_amount VARCHAR(512) NULL",
  );
}

async function ensureRawMaterialSchema(db: AppDatabase) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS raw_material_receipts (
      id INT NOT NULL AUTO_INCREMENT,
      receipt_date DATE NOT NULL,
      vehicle_number VARCHAR(64) NOT NULL DEFAULT '',
      name VARCHAR(255) NULL,
      specification VARCHAR(255) NULL,
      unit VARCHAR(64) NULL,
      quantity INT NULL,
      document_weight DECIMAL(18,6) NOT NULL,
      document_weight_scale TINYINT UNSIGNED NOT NULL DEFAULT 3,
      unit_price DECIMAL(18,2) NULL,
      amount DECIMAL(18,2) NOT NULL,
      weighbridge_weight DECIMAL(18,6) NOT NULL,
      weighbridge_weight_scale TINYINT UNSIGNED NOT NULL DEFAULT 3,
      weight_difference DECIMAL(18,6) NOT NULL,
      weight_difference_scale TINYINT UNSIGNED NOT NULL DEFAULT 3,
      supplier_name VARCHAR(255) NULL,
      notes VARCHAR(1000) NULL,
      created_by_user_id INT NULL,
      created_by_name VARCHAR(255) NOT NULL DEFAULT '',
      updated_by_user_id INT NULL,
      updated_by_name VARCHAR(255) NOT NULL DEFAULT '',
      created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      updated_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (id),
      KEY idx_raw_material_receipts_date (receipt_date),
      KEY idx_raw_material_receipts_vehicle_number (vehicle_number),
      KEY idx_raw_material_receipts_name (name),
      KEY idx_raw_material_receipts_created_by (created_by_user_id),
      KEY idx_raw_material_receipts_updated_by (updated_by_user_id),
      CONSTRAINT fk_raw_material_receipts_created_by FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT fk_raw_material_receipts_updated_by FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_raw_material_receipts_quantity CHECK (quantity > 0),
      CONSTRAINT chk_raw_material_receipts_document_weight CHECK (document_weight > 0),
      CONSTRAINT chk_raw_material_receipts_unit_price CHECK (unit_price >= 0),
      CONSTRAINT chk_raw_material_receipts_weighbridge_weight CHECK (weighbridge_weight > 0)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS raw_material_receipt_groups (
      id INT NOT NULL AUTO_INCREMENT,
      receipt_id INT NOT NULL,
      position INT NOT NULL,
      name VARCHAR(255) NOT NULL,
      supplier_name VARCHAR(255) NOT NULL,
      document_weight DECIMAL(18,6) NOT NULL,
      document_weight_scale TINYINT UNSIGNED NOT NULL DEFAULT 3,
      unit_price DECIMAL(18,2) NULL,
      amount DECIMAL(18,2) NULL,
      weighbridge_weight DECIMAL(18,6) NOT NULL,
      weighbridge_weight_scale TINYINT UNSIGNED NOT NULL DEFAULT 3,
      weight_difference DECIMAL(18,6) NOT NULL,
      weight_difference_scale TINYINT UNSIGNED NOT NULL DEFAULT 3,
      PRIMARY KEY (id),
      UNIQUE KEY uq_raw_material_receipt_groups_position (receipt_id, position),
      KEY idx_raw_material_receipt_groups_supplier (supplier_name),
      KEY idx_raw_material_receipt_groups_name (name),
      CONSTRAINT fk_raw_material_receipt_groups_receipt FOREIGN KEY (receipt_id) REFERENCES raw_material_receipts(id) ON DELETE CASCADE,
      CONSTRAINT chk_raw_material_receipt_groups_position CHECK (position >= 0),
      CONSTRAINT chk_raw_material_receipt_groups_document_weight CHECK (document_weight > 0),
      CONSTRAINT chk_raw_material_receipt_groups_unit_price CHECK (unit_price IS NULL OR unit_price >= 0),
      CONSTRAINT chk_raw_material_receipt_groups_weighbridge_weight CHECK (weighbridge_weight > 0)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS raw_material_receipt_lines (
      id INT NOT NULL AUTO_INCREMENT,
      group_id INT NOT NULL,
      position INT NOT NULL,
      specification VARCHAR(255) NOT NULL,
      unit VARCHAR(64) NOT NULL,
      quantity INT NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_raw_material_receipt_lines_position (group_id, position),
      CONSTRAINT fk_raw_material_receipt_lines_group FOREIGN KEY (group_id) REFERENCES raw_material_receipt_groups(id) ON DELETE CASCADE,
      CONSTRAINT chk_raw_material_receipt_lines_position CHECK (position >= 0),
      CONSTRAINT chk_raw_material_receipt_lines_quantity CHECK (quantity > 0)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS raw_material_receipt_audits (
      id INT NOT NULL AUTO_INCREMENT,
      receipt_id INT NOT NULL,
      action VARCHAR(16) NOT NULL,
      before_json LONGTEXT NULL,
      after_json LONGTEXT NOT NULL,
      changed_by_user_id INT NULL,
      changed_by_name VARCHAR(255) NOT NULL DEFAULT '',
      changed_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (id),
      KEY idx_raw_material_receipt_audits_receipt (receipt_id, changed_at),
      KEY idx_raw_material_receipt_audits_user (changed_by_user_id),
      CONSTRAINT fk_raw_material_receipt_audits_receipt FOREIGN KEY (receipt_id) REFERENCES raw_material_receipts(id),
      CONSTRAINT fk_raw_material_receipt_audits_user FOREIGN KEY (changed_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_raw_material_receipt_audits_action CHECK (action IN ('create', 'update'))
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS raw_material_weight_movements (
      id INT NOT NULL AUTO_INCREMENT,
      receipt_id INT NULL,
      movement_type VARCHAR(16) NOT NULL,
      source_type VARCHAR(64) NOT NULL,
      source_id INT NULL,
      weight_delta DECIMAL(18,6) NOT NULL,
      weight_delta_scale TINYINT UNSIGNED NOT NULL DEFAULT 3,
      reversal_of_movement_id INT NULL,
      reason VARCHAR(255) NOT NULL DEFAULT '',
      operator_user_id INT NULL,
      operator_name VARCHAR(255) NOT NULL DEFAULT '',
      occurred_at DATETIME NOT NULL,
      created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (id),
      UNIQUE KEY uq_raw_material_weight_reversal (reversal_of_movement_id),
      KEY idx_raw_material_weight_receipt (receipt_id),
      KEY idx_raw_material_weight_source (source_type, source_id),
      KEY idx_raw_material_weight_occurred_at (occurred_at),
      KEY idx_raw_material_weight_operator (operator_user_id),
      CONSTRAINT fk_raw_material_weight_receipt FOREIGN KEY (receipt_id) REFERENCES raw_material_receipts(id),
      CONSTRAINT fk_raw_material_weight_reversal FOREIGN KEY (reversal_of_movement_id) REFERENCES raw_material_weight_movements(id),
      CONSTRAINT fk_raw_material_weight_operator FOREIGN KEY (operator_user_id) REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT chk_raw_material_weight_type CHECK (movement_type IN ('inbound', 'outbound', 'adjustment', 'reversal')),
      CONSTRAINT chk_raw_material_weight_delta CHECK (weight_delta <> 0)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  for (const [table, column] of [
    ["raw_material_receipts", "document_weight_scale"],
    ["raw_material_receipts", "weighbridge_weight_scale"],
    ["raw_material_receipts", "weight_difference_scale"],
    ["raw_material_receipt_groups", "document_weight_scale"],
    ["raw_material_receipt_groups", "weighbridge_weight_scale"],
    ["raw_material_receipt_groups", "weight_difference_scale"],
    ["raw_material_weight_movements", "weight_delta_scale"],
  ] as const) {
    await ensureColumn(
      db,
      table,
      column,
      `${column} TINYINT UNSIGNED NOT NULL DEFAULT 3`,
    );
  }
  for (const [table, column] of [
    ["raw_material_receipts", "document_weight"],
    ["raw_material_receipts", "weighbridge_weight"],
    ["raw_material_receipts", "weight_difference"],
    ["raw_material_receipt_groups", "document_weight"],
    ["raw_material_receipt_groups", "weighbridge_weight"],
    ["raw_material_receipt_groups", "weight_difference"],
    ["raw_material_weight_movements", "weight_delta"],
  ] as const) {
    await ensureDecimalColumn(db, table, column, 18, 6, false);
  }

  await ensureColumn(
    db,
    "raw_material_receipts",
    "vehicle_number",
    "vehicle_number VARCHAR(64) NOT NULL DEFAULT '' AFTER receipt_date",
  );
  await ensureIndex(
    db,
    "raw_material_receipts",
    "idx_raw_material_receipts_vehicle_number",
    "vehicle_number",
  );
  await backfillRawMaterialReceiptStructure(db);
  for (const [column, definition] of [
    ["name", "VARCHAR(255) NULL"],
    ["specification", "VARCHAR(255) NULL"],
    ["unit", "VARCHAR(64) NULL"],
    ["quantity", "INT NULL"],
    ["unit_price", "DECIMAL(18,2) NULL"],
    ["supplier_name", "VARCHAR(255) NULL"],
    ["notes", "VARCHAR(1000) NULL"],
  ] as const) {
    await ensureNullableColumn(db, "raw_material_receipts", column, definition);
  }
}

async function backfillRawMaterialReceiptStructure(db: AppDatabase) {
  if (!(await columnExists(db, "raw_material_receipts", "name"))) return;

  await db.exec(`
    UPDATE raw_material_receipts
    SET vehicle_number = LEFT(TRIM(COALESCE(notes, '')), 64)
    WHERE vehicle_number = '' AND TRIM(COALESCE(notes, '')) <> '';

    INSERT INTO raw_material_receipt_groups (
      receipt_id, position, name, supplier_name, document_weight,
      unit_price, amount, weighbridge_weight, weight_difference
    )
    SELECT
      r.id, 0, r.name, r.supplier_name, r.document_weight,
      r.unit_price, r.amount, r.weighbridge_weight, r.weight_difference
    FROM raw_material_receipts r
    LEFT JOIN raw_material_receipt_groups g ON g.receipt_id = r.id
    WHERE g.id IS NULL
      AND r.name IS NOT NULL
      AND r.supplier_name IS NOT NULL;

    INSERT INTO raw_material_receipt_lines (
      group_id, position, specification, unit, quantity
    )
    SELECT g.id, 0, r.specification, r.unit, r.quantity
    FROM raw_material_receipts r
    JOIN raw_material_receipt_groups g
      ON g.receipt_id = r.id AND g.position = 0
    LEFT JOIN raw_material_receipt_lines l ON l.group_id = g.id
    WHERE l.id IS NULL
      AND r.specification IS NOT NULL
      AND r.unit IS NOT NULL
      AND r.quantity IS NOT NULL;
  `);
}

async function ensureProductOutboundDraftSchema(db: AppDatabase) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS product_outbound_drafts (
      id INT NOT NULL AUTO_INCREMENT,
      product_name VARCHAR(255) NOT NULL,
      project_name VARCHAR(255) NOT NULL,
      source_department_id INT NOT NULL,
      target_department_id INT NULL,
      finished_quantity INT NOT NULL DEFAULT 1,
      notes VARCHAR(1000) NOT NULL DEFAULT '',
      outbound_at DATETIME NOT NULL,
      status VARCHAR(16) NOT NULL DEFAULT 'pending',
      confirmed_product_outbound_id INT NULL,
      created_by_user_id INT NULL,
      confirmed_by_user_id INT NULL,
      cancelled_by_user_id INT NULL,
      confirmed_at DATETIME NULL,
      cancelled_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      updated_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      PRIMARY KEY (id),
      KEY idx_product_outbound_drafts_status (status),
      KEY idx_product_outbound_drafts_source_department_id (source_department_id),
      KEY idx_product_outbound_drafts_target_department_id (target_department_id),
      KEY idx_product_outbound_drafts_confirmed_product_outbound_id (confirmed_product_outbound_id),
      KEY idx_product_outbound_drafts_created_by_user_id (created_by_user_id),
      CONSTRAINT fk_product_outbound_drafts_source_department_id FOREIGN KEY (source_department_id) REFERENCES departments(id),
      CONSTRAINT fk_product_outbound_drafts_target_department_id FOREIGN KEY (target_department_id) REFERENCES departments(id),
      CONSTRAINT fk_product_outbound_drafts_confirmed_product_outbound_id FOREIGN KEY (confirmed_product_outbound_id) REFERENCES product_outbounds(id),
      CONSTRAINT fk_product_outbound_drafts_created_by_user_id FOREIGN KEY (created_by_user_id) REFERENCES users(id),
      CONSTRAINT fk_product_outbound_drafts_confirmed_by_user_id FOREIGN KEY (confirmed_by_user_id) REFERENCES users(id),
      CONSTRAINT fk_product_outbound_drafts_cancelled_by_user_id FOREIGN KEY (cancelled_by_user_id) REFERENCES users(id),
      CONSTRAINT chk_product_outbound_drafts_status CHECK (status IN ('pending', 'confirmed', 'cancelled'))
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS product_outbound_draft_components (
      id INT NOT NULL AUTO_INCREMENT,
      draft_id INT NOT NULL,
      item_id INT NOT NULL,
      quantity DECIMAL(42,30) NOT NULL,
      sort_order INT NOT NULL DEFAULT 0,
      PRIMARY KEY (id),
      KEY idx_product_outbound_draft_components_draft_id (draft_id),
      KEY idx_product_outbound_draft_components_item_id (item_id),
      CONSTRAINT fk_product_outbound_draft_components_draft_id FOREIGN KEY (draft_id) REFERENCES product_outbound_drafts(id),
      CONSTRAINT fk_product_outbound_draft_components_item_id FOREIGN KEY (item_id) REFERENCES items(id),
      CONSTRAINT chk_product_outbound_draft_components_quantity CHECK (quantity > 0)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

    CREATE TABLE IF NOT EXISTS inventory_reservations (
      id INT NOT NULL AUTO_INCREMENT,
      draft_id INT NOT NULL,
      item_id INT NOT NULL,
      department_id INT NOT NULL,
      quantity DECIMAL(42,30) NOT NULL,
      status VARCHAR(16) NOT NULL DEFAULT 'active',
      created_at DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()),
      released_at DATETIME NULL,
      consumed_at DATETIME NULL,
      PRIMARY KEY (id),
      KEY idx_inventory_reservations_draft_id (draft_id),
      KEY idx_inventory_reservations_item_department_status (item_id, department_id, status),
      CONSTRAINT fk_inventory_reservations_draft_id FOREIGN KEY (draft_id) REFERENCES product_outbound_drafts(id),
      CONSTRAINT fk_inventory_reservations_item_id FOREIGN KEY (item_id) REFERENCES items(id),
      CONSTRAINT fk_inventory_reservations_department_id FOREIGN KEY (department_id) REFERENCES departments(id),
      CONSTRAINT chk_inventory_reservations_quantity CHECK (quantity > 0),
      CONSTRAINT chk_inventory_reservations_status CHECK (status IN ('active', 'consumed', 'released'))
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
}

async function ensureOutboundQuantityPrecisionSchema(db: AppDatabase) {
  for (const [table, column] of [
    ["recycling_records", "quantity"],
    ["product_outbound_components", "quantity"],
    ["product_outbound_draft_components", "quantity"],
    ["inventory_reservations", "quantity"],
  ] as const) {
    await ensureDecimalColumn(db, table, column, 42, 30, false);
  }
}

async function ensureProductionRecordCompatibility(db: AppDatabase) {
  await ensureNullableColumn(
    db,
    "product_outbounds",
    "finished_good_id",
    "INT NULL",
  );
  await ensureNullableColumn(
    db,
    "product_outbounds",
    "target_department_id",
    "INT NULL",
  );
  await ensureNullableColumn(
    db,
    "product_outbound_drafts",
    "target_department_id",
    "INT NULL",
  );
  await ensureDeleteSetNullForeignKey(
    db,
    "finished_good_movements",
    "fk_finished_good_movements_operator_user_id",
    "operator_user_id",
  );
  await ensureDeleteSetNullForeignKey(
    db,
    "shipments",
    "fk_shipments_operator_user_id",
    "operator_user_id",
  );
}

async function ensureInventoryTransactionSchema(db: AppDatabase) {
  await ensureColumn(
    db,
    "stock_movements",
    "transaction_id",
    "transaction_id INT NULL",
  );
  await ensureColumn(
    db,
    "finished_good_movements",
    "transaction_id",
    "transaction_id INT NULL",
  );
  await ensureIndex(
    db,
    "stock_movements",
    "idx_stock_movements_transaction_id",
    "transaction_id",
  );
  await ensureIndex(
    db,
    "finished_good_movements",
    "idx_finished_good_movements_transaction_id",
    "transaction_id",
  );
  await ensureForeignKey(
    db,
    "stock_movements",
    "fk_stock_movements_transaction_id",
    "transaction_id",
    "inventory_transactions",
    "id",
  );
  await ensureForeignKey(
    db,
    "finished_good_movements",
    "fk_finished_good_movements_transaction_id",
    "transaction_id",
    "inventory_transactions",
    "id",
  );
}

async function ensureMoneyColumnTypes(db: AppDatabase) {
  await ensureDecimalColumn(db, "finished_good_movements", "amount", 18, 6);
  for (const column of [
    "freight_amount",
    "invoice_service_fee",
    "fuel_card_payment",
    "cash_payment",
    "platform_payment",
  ]) {
    await ensureDecimalColumn(db, "shipments", column, 18, 6);
  }
}

async function ensureDecimalColumn(
  db: AppDatabase,
  table: string,
  column: string,
  precision: number,
  scale: number,
  nullable = true,
) {
  const rows = await db.query<{
    DATA_TYPE: string;
    NUMERIC_PRECISION: number | null;
    NUMERIC_SCALE: number | null;
    IS_NULLABLE: "YES" | "NO";
  }>(
    `
    SELECT DATA_TYPE, NUMERIC_PRECISION, NUMERIC_SCALE, IS_NULLABLE
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = ?
      AND COLUMN_NAME = ?
  `,
    [table, column],
  );
  const current = rows[0];
  if (
    current?.DATA_TYPE === "decimal" &&
    Number(current.NUMERIC_PRECISION) === precision &&
    Number(current.NUMERIC_SCALE) === scale &&
    current.IS_NULLABLE === (nullable ? "YES" : "NO")
  ) {
    return;
  }
  await db.exec(
    `ALTER TABLE ${quoteIdentifier(table)} MODIFY COLUMN ${quoteIdentifier(column)} DECIMAL(${precision},${scale}) ${nullable ? "NULL" : "NOT NULL"}`,
  );
}

async function backfillConsumeMovementAmounts(db: AppDatabase) {
  const movements = await db.query<{
    id: number | string;
    itemId: number | string;
    flowType: string;
    quantityDelta: number | string;
    amount: number | string | null;
  }>(`
    SELECT id, item_id AS itemId, flow_type AS flowType, quantity_delta AS quantityDelta, amount
    FROM stock_movements
    ORDER BY item_id, created_at, id
  `);

  let currentItemId: number | null = null;
  let layers: Array<{ quantity: number; amount: number | null }> = [];
  for (const movement of movements) {
    const itemId = Number(movement.itemId);
    if (itemId !== currentItemId) {
      currentItemId = itemId;
      layers = [];
    }

    const quantityDelta = Number(movement.quantityDelta);
    if (quantityDelta > 0) {
      layers.push({
        quantity: quantityDelta,
        amount: movement.amount === null ? null : Number(movement.amount),
      });
      continue;
    }
    if (quantityDelta >= 0) continue;

    let remaining = -quantityDelta;
    let consumedAmount = 0;
    let amountKnown = true;
    while (remaining > 0 && layers.length) {
      const layer = layers[0];
      const consumedQuantity = Math.min(layer.quantity, remaining);
      if (layer.amount === null) {
        amountKnown = false;
      } else {
        const allocatedAmount =
          (layer.amount / layer.quantity) * consumedQuantity;
        consumedAmount += allocatedAmount;
        layer.amount -= allocatedAmount;
      }
      layer.quantity -= consumedQuantity;
      remaining -= consumedQuantity;
      if (layer.quantity <= 0) layers.shift();
    }
    if (remaining > 0) amountKnown = false;

    if (
      movement.flowType === "consume" &&
      movement.amount === null &&
      amountKnown
    ) {
      await db
        .prepare(
          "UPDATE stock_movements SET amount = ? WHERE id = ? AND amount IS NULL",
        )
        .run(-roundDecimal(consumedAmount, 6), Number(movement.id));
    }
  }
}

function roundDecimal(value: number, scale: number) {
  const factor = 10 ** scale;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

async function migrateFinishedGoodIdentity(db: AppDatabase) {
  if (!(await tableExists(db, "finished_goods"))) return;

  if (
    await indexExists(
      db,
      "finished_goods",
      "uq_finished_goods_product_usage_inventory",
    )
  ) {
    await db.exec(
      "ALTER TABLE finished_goods DROP INDEX uq_finished_goods_product_usage_inventory",
    );
  }
  if (
    !(await indexExists(
      db,
      "finished_goods",
      "uq_finished_goods_product_project_usage_inventory",
    ))
  ) {
    await db.exec(
      "ALTER TABLE finished_goods ADD UNIQUE INDEX uq_finished_goods_product_project_usage_inventory (product_name, project_name, usage_inventory_key)",
    );
  }
}

async function migrateInventorySourceTypes(db: AppDatabase) {
  if (await tableExists(db, "suppliers")) {
    await dropCheckConstraintIfExists(db, "suppliers", "chk_suppliers_source");
  }
  if (await tableExists(db, "stock_movements")) {
    await dropCheckConstraintIfExists(
      db,
      "stock_movements",
      "chk_stock_movements_source_type",
    );
  }

  if (await tableExists(db, "stock_movements")) {
    await db.exec(
      "UPDATE stock_movements SET source_type = 'purchase' WHERE source_type IN ('offline', 'taobao')",
    );
    await db.exec(
      "UPDATE stock_movements SET flow_type = 'manual_inbound' WHERE flow_type = 'taobao_inbound'",
    );
    await db.exec(
      "UPDATE stock_movements SET reason = '采购入库' WHERE reason = '淘宝入库'",
    );
  }

  if (await tableExists(db, "suppliers")) {
    await db.exec(
      "UPDATE suppliers SET source = 'purchase' WHERE source IN ('offline', 'taobao')",
    );
    await addCheckConstraintIfMissing(
      db,
      "suppliers",
      "chk_suppliers_source",
      "source IN ('purchase', 'other')",
    );
  }

  if (await tableExists(db, "stock_movements")) {
    await addCheckConstraintIfMissing(
      db,
      "stock_movements",
      "chk_stock_movements_source_type",
      "source_type IN ('purchase', 'other')",
    );
  }
}

async function backfillRawMaterialSuppliers(db: AppDatabase) {
  if (
    !(await tableExists(db, "suppliers")) ||
    !(await tableExists(db, "raw_material_receipts"))
  )
    return;

  await db.exec(`
    INSERT IGNORE INTO suppliers (name, source)
    SELECT DISTINCT TRIM(supplier_name), 'other'
    FROM raw_material_receipt_groups
    WHERE TRIM(supplier_name) <> ''
  `);
}

async function ensureShipmentLineSchema(db: AppDatabase) {
  if (!(await tableExists(db, "shipment_lines"))) return;

  await ensureColumn(
    db,
    "shipment_lines",
    "line_type",
    "line_type VARCHAR(16) NOT NULL DEFAULT 'finished_good'",
  );
  await ensureColumn(
    db,
    "shipment_lines",
    "finished_good_movement_id",
    "finished_good_movement_id INT NULL",
  );
  await ensureColumn(db, "shipment_lines", "item_id", "item_id INT NULL");
  await ensureColumn(
    db,
    "shipment_lines",
    "stock_movement_id",
    "stock_movement_id INT NULL",
  );

  if (
    await foreignKeyExists(
      db,
      "shipment_lines",
      "fk_shipment_lines_finished_good_id",
    )
  ) {
    await db.exec(
      "ALTER TABLE shipment_lines DROP FOREIGN KEY fk_shipment_lines_finished_good_id",
    );
  }
  if (await columnExists(db, "shipment_lines", "movement_id")) {
    if (
      await foreignKeyExists(
        db,
        "shipment_lines",
        "fk_shipment_lines_movement_id",
      )
    ) {
      await db.exec(
        "ALTER TABLE shipment_lines DROP FOREIGN KEY fk_shipment_lines_movement_id",
      );
    }
    await db.exec(
      "UPDATE shipment_lines SET finished_good_movement_id = movement_id WHERE finished_good_movement_id IS NULL",
    );
    await db.exec(
      "ALTER TABLE shipment_lines MODIFY COLUMN movement_id INT NULL",
    );
  }

  await db.exec(
    "UPDATE shipment_lines SET line_type = 'finished_good' WHERE line_type = '' OR line_type IS NULL",
  );
  await db.exec(
    "ALTER TABLE shipment_lines MODIFY COLUMN finished_good_id INT NULL",
  );

  await ensureIndex(
    db,
    "shipment_lines",
    "idx_shipment_lines_line_type",
    "line_type",
  );
  await ensureIndex(
    db,
    "shipment_lines",
    "idx_shipment_lines_finished_good_movement_id",
    "finished_good_movement_id",
  );
  await ensureIndex(
    db,
    "shipment_lines",
    "idx_shipment_lines_item_id",
    "item_id",
  );
  await ensureIndex(
    db,
    "shipment_lines",
    "idx_shipment_lines_stock_movement_id",
    "stock_movement_id",
  );

  await ensureForeignKey(
    db,
    "shipment_lines",
    "fk_shipment_lines_finished_good_id",
    "finished_good_id",
    "finished_goods",
    "id",
  );
  await ensureForeignKey(
    db,
    "shipment_lines",
    "fk_shipment_lines_finished_good_movement_id",
    "finished_good_movement_id",
    "finished_good_movements",
    "id",
  );
  await ensureForeignKey(
    db,
    "shipment_lines",
    "fk_shipment_lines_item_id",
    "item_id",
    "items",
    "id",
  );
  await ensureForeignKey(
    db,
    "shipment_lines",
    "fk_shipment_lines_stock_movement_id",
    "stock_movement_id",
    "stock_movements",
    "id",
  );
  await addCheckConstraintIfMissing(
    db,
    "shipment_lines",
    "chk_shipment_lines_line_type",
    "line_type IN ('finished_good', 'inventory')",
  );
}

async function dropInboundDraftSchema(db: AppDatabase) {
  if (await tableExists(db, "stock_movements")) {
    if (
      await foreignKeyExists(
        db,
        "stock_movements",
        "fk_stock_movements_draft_id",
      )
    ) {
      await db.exec(
        "ALTER TABLE stock_movements DROP FOREIGN KEY fk_stock_movements_draft_id",
      );
    }
    if (
      await indexExists(db, "stock_movements", "idx_stock_movements_draft_id")
    ) {
      await db.exec(
        "ALTER TABLE stock_movements DROP INDEX idx_stock_movements_draft_id",
      );
    }
    if (await columnExists(db, "stock_movements", "draft_id")) {
      await db.exec("ALTER TABLE stock_movements DROP COLUMN draft_id");
    }
  }

  if (await tableExists(db, "inbound_drafts")) {
    await db.exec("DROP TABLE inbound_drafts");
  }
}

async function ensureColumn(
  db: AppDatabase,
  table: string,
  column: string,
  definition: string,
) {
  if (await columnExists(db, table, column)) return;
  await db.exec(
    `ALTER TABLE ${quoteIdentifier(table)} ADD COLUMN ${definition}`,
  );
}

async function ensureIndex(
  db: AppDatabase,
  table: string,
  indexName: string,
  column: string,
) {
  if (await indexExists(db, table, indexName)) return;
  await db.exec(
    `ALTER TABLE ${quoteIdentifier(table)} ADD INDEX ${quoteIdentifier(indexName)} (${quoteIdentifier(column)})`,
  );
}

async function ensureForeignKey(
  db: AppDatabase,
  table: string,
  constraintName: string,
  column: string,
  referencedTable: string,
  referencedColumn: string,
) {
  if (await foreignKeyExists(db, table, constraintName)) return;
  await db.exec(
    `ALTER TABLE ${quoteIdentifier(table)} ADD CONSTRAINT ${quoteIdentifier(constraintName)} FOREIGN KEY (${quoteIdentifier(
      column,
    )}) REFERENCES ${quoteIdentifier(referencedTable)}(${quoteIdentifier(referencedColumn)})`,
  );
}

async function tableExists(db: AppDatabase, table: string) {
  const rows = await db.query<{ TABLE_NAME: string }>(
    `
    SELECT TABLE_NAME
    FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = ?
  `,
    [table],
  );
  return rows.length > 0;
}

async function columnExists(db: AppDatabase, table: string, column: string) {
  const rows = await db.query<{ COLUMN_NAME: string }>(
    `
    SELECT COLUMN_NAME
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = ?
      AND COLUMN_NAME = ?
  `,
    [table, column],
  );
  return rows.length > 0;
}

async function ensureNullableColumn(
  db: AppDatabase,
  table: string,
  column: string,
  definition: string,
) {
  const rows = await db.query<{ IS_NULLABLE: "YES" | "NO" }>(
    `
    SELECT IS_NULLABLE
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = ?
      AND COLUMN_NAME = ?
  `,
    [table, column],
  );
  if (!rows.length || rows[0].IS_NULLABLE === "YES") return;
  await db.exec(
    `ALTER TABLE ${quoteIdentifier(table)} MODIFY COLUMN ${quoteIdentifier(column)} ${definition}`,
  );
}

async function ensureDeleteSetNullForeignKey(
  db: AppDatabase,
  table: string,
  constraint: string,
  column: string,
) {
  const rows = await db.query<{ DELETE_RULE: string }>(
    `
    SELECT DELETE_RULE
    FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE()
      AND TABLE_NAME = ?
      AND CONSTRAINT_NAME = ?
  `,
    [table, constraint],
  );
  if (rows[0]?.DELETE_RULE === "SET NULL") return;
  if (rows.length) {
    await db.exec(
      `ALTER TABLE ${quoteIdentifier(table)} DROP FOREIGN KEY ${quoteIdentifier(constraint)}`,
    );
  }
  await db.exec(
    `ALTER TABLE ${quoteIdentifier(table)} ADD CONSTRAINT ${quoteIdentifier(constraint)} FOREIGN KEY (${quoteIdentifier(column)}) REFERENCES users(id) ON DELETE SET NULL`,
  );
}

async function indexExists(db: AppDatabase, table: string, indexName: string) {
  const rows = await db.query<{ INDEX_NAME: string }>(
    `
    SELECT INDEX_NAME
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = ?
      AND INDEX_NAME = ?
  `,
    [table, indexName],
  );
  return rows.length > 0;
}

async function foreignKeyExists(
  db: AppDatabase,
  table: string,
  constraintName: string,
) {
  const rows = await db.query<{ CONSTRAINT_NAME: string }>(
    `
    SELECT CONSTRAINT_NAME
    FROM information_schema.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = ?
      AND CONSTRAINT_NAME = ?
      AND REFERENCED_TABLE_NAME IS NOT NULL
  `,
    [table, constraintName],
  );
  return rows.length > 0;
}

async function checkConstraintExists(
  db: AppDatabase,
  table: string,
  constraintName: string,
) {
  const rows = await db.query<{ CONSTRAINT_NAME: string }>(
    `
    SELECT CONSTRAINT_NAME
    FROM information_schema.TABLE_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE()
      AND TABLE_NAME = ?
      AND CONSTRAINT_NAME = ?
      AND CONSTRAINT_TYPE = 'CHECK'
  `,
    [table, constraintName],
  );
  return rows.length > 0;
}

async function dropCheckConstraintIfExists(
  db: AppDatabase,
  table: string,
  constraintName: string,
) {
  if (!(await checkConstraintExists(db, table, constraintName))) return;
  await db.exec(
    `ALTER TABLE ${quoteIdentifier(table)} DROP CHECK ${quoteIdentifier(constraintName)}`,
  );
}

async function addCheckConstraintIfMissing(
  db: AppDatabase,
  table: string,
  constraintName: string,
  expression: string,
) {
  if (await checkConstraintExists(db, table, constraintName)) return;
  await db.exec(
    `ALTER TABLE ${quoteIdentifier(table)} ADD CONSTRAINT ${quoteIdentifier(constraintName)} CHECK (${expression})`,
  );
}

async function seedReferenceData(db: AppDatabase) {
  for (const department of departmentSeeds) {
    await db
      .prepare(
        `
        INSERT INTO departments (code, name, is_warehouse)
        VALUES (?, ?, ?)
        ON DUPLICATE KEY UPDATE name = VALUES(name), is_warehouse = VALUES(is_warehouse), updated_at = UTC_TIMESTAMP()
      `,
      )
      .run(department.code, department.name, department.isWarehouse ? 1 : 0);
  }

  await seedUser(db, {
    username: process.env.BOSS_USERNAME || "boss",
    password: process.env.BOSS_PASSWORD || "boss123",
    displayName: "老板",
    role: "boss",
    departmentCode: null,
  });

  const staffUsers = [
    { username: "warehouse", displayName: "库房", departmentCode: "warehouse" },
    { username: "diangong", displayName: "电工组", departmentCode: "diangong" },
    { username: "yeya", displayName: "液压组", departmentCode: "yeya" },
    { username: "xingzou", displayName: "行走组", departmentCode: "xingzou" },
    { username: "buliao", displayName: "布料组", departmentCode: "buliao" },
    { username: "qita", displayName: "其他", departmentCode: "qita" },
  ];

  for (const user of staffUsers) {
    await seedUser(db, {
      ...user,
      password:
        process.env[`${user.username.toUpperCase()}_PASSWORD`] ||
        `${user.username}123`,
      role: "staff",
    });
  }

  for (const category of defaultItemCategories) {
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
}

async function seedUser(
  db: AppDatabase,
  input: {
    username: string;
    password: string;
    displayName: string;
    role: "boss" | "staff";
    departmentCode: string | null;
  },
) {
  const department = input.departmentCode
    ? await db
        .prepare("SELECT id FROM departments WHERE code = ?")
        .get<{ id: number }>(input.departmentCode)
    : null;

  await db
    .prepare(
      `
      INSERT INTO users (username, password_hash, display_name, role, department_id, active)
      VALUES (?, ?, ?, ?, ?, 1)
      ON DUPLICATE KEY UPDATE
        password_hash = VALUES(password_hash),
        display_name = VALUES(display_name),
        role = VALUES(role),
        department_id = VALUES(department_id),
        active = 1,
        updated_at = UTC_TIMESTAMP()
    `,
    )
    .run(
      input.username,
      hashPassword(input.password),
      input.displayName,
      input.role,
      department?.id ?? null,
    );
}

class MysqlDatabase implements AppDatabase {
  constructor(
    private readonly executor: Executor,
    private readonly pool?: Pool,
  ) {}

  prepare(sql: string): Statement {
    return new MysqlStatement(this.executor, sql);
  }

  async exec(sql: string, params: unknown[] = []): Promise<void> {
    await this.executor.query(sql, params as never[]);
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<T[]> {
    const [rows] = await this.executor.execute<RowDataPacket[]>(
      sql,
      params as never[],
    );
    return rows as T[];
  }

  async transaction<T>(fn: (db: AppDatabase) => Promise<T>): Promise<T> {
    if (!isPool(this.executor)) return fn(this);

    const connection = await this.executor.getConnection();
    try {
      await connection.beginTransaction();
      const result = await fn(new MysqlDatabase(connection));
      await connection.commit();
      return result;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  async close(): Promise<void> {
    if (this.pool) await this.pool.end();
  }
}

class MysqlStatement implements Statement {
  constructor(
    private readonly executor: Executor,
    private readonly sql: string,
  ) {}

  async all<T = Record<string, unknown>>(...params: unknown[]): Promise<T[]> {
    const [rows] = await this.executor.execute<RowDataPacket[]>(
      this.sql,
      params as never[],
    );
    return rows as T[];
  }

  async get<T = Record<string, unknown>>(
    ...params: unknown[]
  ): Promise<T | undefined> {
    const rows = await this.all<T>(...params);
    return rows[0];
  }

  async run(...params: unknown[]): Promise<RunResult> {
    const [result] = await this.executor.execute<ResultSetHeader>(
      this.sql,
      params as never[],
    );
    return {
      changes: result.affectedRows,
      insertId: result.insertId,
    };
  }
}

async function ensureDatabase(config: DatabaseConfig): Promise<void> {
  const connection = await createConnection({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    dateStrings: true,
    decimalNumbers: true,
    multipleStatements: true,
    timezone: "Z",
  });

  try {
    await connection.execute(
      `CREATE DATABASE IF NOT EXISTS ${quoteIdentifier(config.database)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    );
  } finally {
    await connection.end();
  }
}

function isPool(executor: Executor): executor is Pool {
  return "getConnection" in executor;
}

function numberEnv(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) ? value : fallback;
}
