import { fileURLToPath } from "node:url";
import path from "node:path";

export async function migrateSqliteToMysql() {
  throw new Error("部门库存版数据库采用清空重建，不再支持旧 SQLite 数据迁移。");
}

const isEntry =
  path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url);
if (isEntry) {
  migrateSqliteToMysql().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
