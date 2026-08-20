# 运行、测试和迁移说明

## MySQL 配置

```powershell
$env:MYSQL_HOST="127.0.0.1"
$env:MYSQL_PORT="3306"
$env:MYSQL_USER="root"
$env:MYSQL_PASSWORD="123456"
$env:MYSQL_DATABASE="warehouse_demo"
```

空数据库首次启动会自动初始化。现有数据库更新时先执行 `npm run db:migrate`，再用 `npm run db:check` 核对；未知数据库版本会停止迁移，不会自动删除历史数据。

`123456` 仅用于本地作品集演示，生产部署必须通过环境变量覆盖为强密码。

## 命令

```powershell
npm install
npm run build
npm run db:migrate
npm run db:check
npm start
```

开发：

```powershell
npm run dev
```

测试：

```powershell
npm test
```

测试会创建并删除以 `warehouse_demo_test_` 开头的临时数据库。可用 `MYSQL_TEST_*` 覆盖测试连接配置。

生产服务器通过私有 GitHub 仓库更新的完整步骤见 `docs/server-update.md`。

## 迁移

部门库存版不迁移旧 SQLite 或旧 MySQL 业务数据。`npm run migrate:sqlite-to-mysql` 会明确报错并退出，避免把旧单库存数据写入新部门库存 schema。

## 初始账号

- `boss / boss123`
- `warehouse / warehouse123`
- `diangong / diangong123`
- `yeya / yeya123`
- `xingzou / xingzou123`
- `buliao / buliao123`
- `qita / qita123`

启动时会重新同步这些种子账号的密码哈希。需要修改默认密码时，设置对应环境变量后重启服务即可。
