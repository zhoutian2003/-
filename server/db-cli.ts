import {
  checkDatabase,
  cleanupLegacyInboundDraftSchema,
  migrateDatabase,
  openDatabaseForMaintenance,
} from "./db";

const command = process.argv[2] ?? "check";
const db = await openDatabaseForMaintenance();

try {
  if (command === "migrate") {
    const status = await migrateDatabase(db);
    console.log(JSON.stringify(status, null, 2));
  } else if (command === "check") {
    const status = await checkDatabase(db);
    console.log(JSON.stringify(status, null, 2));
    if (!status.ready) process.exitCode = 1;
  } else if (command === "cleanup-legacy-inbound") {
    await cleanupLegacyInboundDraftSchema(db);
    console.log("旧入库草稿结构已清理。 ");
  } else {
    throw new Error(`未知数据库命令：${command}`);
  }
} finally {
  await db.close();
}
