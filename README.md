# 库房出入库管理系统

本项目是本地网页版库房管理系统，当前业务模型为“库房 + 部门独立普通库存 + 纯扣料成品制作”。

## 当前状态

- 前端：React + TypeScript + Vite
- 后端：Node.js + Express
- 数据库：MySQL
- 默认访问地址：http://127.0.0.1:3001
- 时间规则：页面日期和导出日期按北京时间显示

## 核心规则

- 库房、 电工组、液压组、行走组、布料组、其他都是部门账号；老板账号对库存业务只查看和导出，不允许写入，但可以管理员工独立账号，并查看按供应商分组的库房采购统计。
- 普通商品主数据和库存按部门独立计算，商品按“部门 + 品种类别 + 商品 + 规格 + 单位”唯一。采购入库只能由库房账号登记，并固定进入库房库存；新登记的采购入库必须填写供应商。
- 原材料使用独立清单和重量流水：库房账号可登记、修改和导出，老板账号只读查看和导出；修改过磅重量会追加差额调整并保留完整审计历史。
- 单件出库支持两种方式：直接使用会扣当前部门库存；调拨给部门会扣当前部门库存并增加目标部门库存。
- 非库房制作部门可以保存、修改、取消和确认成品制作草稿。草稿阶段预占普通库存，确认后按 FIFO 扣减所用库存并记录材料成本，不生成成品库存，也不向库房入库。
- 老板可查看和导出全厂成品制作历史；库房部门不能查看或操作成品制作。成品库存和成品发货功能已停用，历史成品、成品流水和发货数据仍保留在数据库中用于兼容与回滚。

## 默认账号

| 账号        | 密码           | 权限                         |
| ----------- | -------------- | ---------------------------- |
| `boss`      | `boss123`      | 查看全公司库存、流水和导出   |
| `warehouse` | `warehouse123` | 库房入库、普通库存出库与调拨 |
| `diangong`  | `diangong123`  | 电工组库存、出库、成品制作   |
| `yeya`      | `yeya123`      | 液压组库存、出库、成品制作   |
| `xingzou`   | `xingzou123`   | 行走组库存、出库、成品制作   |
| `buliao`    | `buliao123`    | 布料组库存、出库、成品制作   |
| `qita`      | `qita123`      | 其他部门库存、出库、成品制作 |

可用环境变量覆盖 `boss` 和库房/部门账号密码，例如 `BOSS_PASSWORD`、`WAREHOUSE_PASSWORD`、`DIANGONG_PASSWORD`。
后端每次启动会同步这些种子账号的角色、部门和密码哈希；修改环境变量后重启即可重置默认账号密码。

员工独立账号由老板账号登录后在“员工账号”页面创建、停用、删除和重置密码；员工账号绑定到某个部门后继承该部门权限。内置种子账号不允许在页面修改或删除。删除员工账号不会删除历史流水里的操作人姓名。

老板账号的“供应商管理”页面汇总库房采购和原材料清单。年份可多选；辅料供应商与原材料供应商分别单选、分别默认选中各自第一家，只影响对应的独立分页表格和导出。每张表一次只展示一家供应商，历史未填写供应商的辅料采购记录归入“未填写供应商”，不会进入原材料筛选，也不会回写或修改历史流水。

“原材料清单”固定展示日期、名称、型号规格、单位、数量、开单重量、单价、金额、过磅重量、下差、供货单位和备注。金额按开单重量乘单价计算，下差按过磅重量减开单重量计算；供货单位会同步为供应商候选并纳入老板的供应商管理页面。

## 数据库

空数据库首次启动会自动创建 MySQL 表结构。当前 schema 版本为 `inventory_value_transactions_v2`，并包含 `002_production_consumption_without_finished_inventory`、`002_raw_material_weight_ledger`、`002_purchase_excel_import` 和 `003_supplier_raw_materials` 迁移；最后一项会把历史原材料供货单位幂等回填为供应商候选。现有数据库更新前使用 `npm run db:migrate` 显式迁移，未知版本或待执行迁移会停止启动并要求人工核对，不会自动删除历史结构。

主要表：

- `departments`、`users`
- `items`、`item_categories`、`suppliers`
- `stock_movements`
- `purchase_import_batches`、`purchase_import_rows`
- `product_outbounds`、`product_outbound_components`
- `product_outbound_drafts`、`product_outbound_draft_components`、`inventory_reservations`
- `finished_goods`、`finished_good_movements`、`shipments`、`shipment_lines`（仅保留历史兼容，运行时不再读写）
- `raw_material_receipts`、`raw_material_receipt_audits`、`raw_material_weight_movements`

## 如何运行项目

推荐使用 Docker 启动，它会同时运行前端、后端、MySQL 和 Nginx，不需要在电脑上单独安装 MySQL。需要调试源码时，再使用后面的本机开发模式。

### 方式一：Docker 一键启动（推荐）

准备环境：

- 安装 Docker Desktop，并确认 Docker Desktop 已启动。
- 在终端执行 `docker --version` 和 `docker compose version`，两条命令都应正常输出版本号。

进入包含 `docker-compose.yml` 的项目目录，然后创建本地环境变量文件。

PowerShell：

```powershell
Copy-Item .env.example .env
```

Windows 命令提示符（CMD）：

```bat
copy .env.example .env
```

打开 `.env`，将内容改为：

```dotenv
MYSQL_ROOT_PASSWORD=123456
COOKIE_SECURE=false

BOSS_PASSWORD=boss123
WAREHOUSE_PASSWORD=warehouse123
DIANGONG_PASSWORD=diangong123
YEYA_PASSWORD=yeya123
XINGZOU_PASSWORD=xingzou123
BULIAO_PASSWORD=buliao123
QITA_PASSWORD=qita123
```

构建并启动全部服务：

```powershell
docker compose up -d --build
docker compose ps
```

第一次构建可能需要几分钟。`docker compose ps` 中的服务均正常后，在浏览器打开：

```text
http://127.0.0.1/
```

查看后端日志：

```powershell
docker compose logs -f app
```

按 `Ctrl+C` 退出日志查看不会停止系统。停止系统时执行：

```powershell
docker compose down
```

该命令会保留 MySQL 数据卷，下次启动仍可继续使用原有数据。再次启动执行 `docker compose up -d` 即可。

### 方式二：本机开发模式

准备环境：

- Node.js `20.19` 及以上版本，或 `22.12` 及以上版本。
- MySQL 8.0 已启动，`root` 密码为 `123456`；也可以在下面的环境变量中填写自己的 MySQL 用户和密码。

先在 CMD 或 PowerShell 中检查 Node.js 和 npm：

```bat
node -v
npm -v
```

如果提示“`node` 或 `npm` 不是内部或外部命令”，请从 [Node.js 官方下载页面](https://nodejs.org/en/download) 下载并安装 Windows LTS 版本。安装时保留默认的 npm 和 Add to PATH 选项；安装完成后关闭所有 CMD/PowerShell 窗口，再重新打开终端运行上面的版本检查。旧终端不会自动获得新 PATH。

在包含 `package.json` 的项目目录中安装锁定版本的依赖：

```powershell
npm ci
```

在同一个终端窗口中设置数据库连接信息。请先看终端提示符：以 `PS` 开头的是 PowerShell，只有 `C:\...>` 的是 Windows 命令提示符（CMD），两者的环境变量语法不同。

PowerShell（提示符类似 `PS C:\Users\Windows>`）：

```powershell
$env:MYSQL_HOST="127.0.0.1"
$env:MYSQL_PORT="3306"
$env:MYSQL_USER="root"
$env:MYSQL_PASSWORD="123456"
$env:MYSQL_DATABASE="warehouse_demo"
```

Windows 命令提示符（提示符类似 `C:\Users\Windows>`）：

```bat
set "MYSQL_HOST=127.0.0.1"
set "MYSQL_PORT=3306"
set "MYSQL_USER=root"
set "MYSQL_PASSWORD=123456"
set "MYSQL_DATABASE=warehouse_demo"
```

这些环境变量只对当前终端窗口有效。设置后不要关闭窗口，继续在同一个窗口运行下面的数据库和启动命令。

初始化并检查数据库：

```powershell
npm run db:migrate
npm run db:check
```

启动前端和后端开发服务器：

```powershell
npm run dev
```

开发模式访问地址：

- 前端页面：http://127.0.0.1:5173/
- 后端接口：http://127.0.0.1:3001/api/health

停止开发服务器请在终端按 `Ctrl+C`。

### 本机生产模式

已经按本机开发模式设置好数据库环境变量后，执行：

```powershell
npm run build
npm start
```

浏览器访问 http://127.0.0.1:3001/。此模式由 Node.js 后端直接提供构建后的前端页面。

> `123456` 和上面的系统账号密码仅用于本地作品集演示。部署到公网前，必须在 `.env` 或服务器环境变量中换成强密码。Docker 数据卷已经初始化后，仅修改 `.env` 不会自动修改现有 MySQL 账号密码。

## 验证

```powershell
npm test
npm run build
```

测试会创建并删除以 `warehouse_demo_test_` 开头的临时 MySQL 数据库。未设置 `MYSQL_TEST_PASSWORD` 或 `MYSQL_PASSWORD` 时，测试默认使用 `123456`。该密码仅用于本地演示，生产部署必须通过环境变量覆盖为强密码。

## 采购入库 Excel 导入

库房账号进入“采购入库”，切换到“Excel 批量导入”即可下载 `.xlsx` 模板，并选择 `.xls` 或 `.xlsx` 文件解析。系统会检查工作簿中的每一个 Sheet（包括隐藏 Sheet），空表会明确标记为已跳过，错误表与正确表互不阻塞；校验通过的 Sheet 需要逐个确认导入。

每个非空 Sheet 的第一行必须严格为：

```text
日期	品种类别	名称	规格型号	单位	数量	单价	金额	备注	供货商	回收属性
```

- 只有备注允许为空，其他字段不跨行承接。
- 日期支持 Excel 日期、`YYYY/M/D` 和 `YYYY-MM-DD`，不能晚于北京时间当天。
- 数量为正整数；单价和金额非负、最多六位小数；`数量 × 单价` 与金额误差不能超过 `0.01`。
- 回收属性只能填写 `1` 或 `0`。
- 文件最大 10 MB，每个 Sheet 最多 5,000 条数据。
- `.xls` 支持 Excel BIFF2 至 BIFF8；不支持密码保护文件，也不接受将 CSV、HTML 或 XML 改名为 `.xls`。
- 每个 Sheet 按规范化内容生成独立指纹；改文件名、改 Sheet 名或调整行序不能绕过重复导入检查。
- 每个成功 Sheet 使用独立事务并记录导入批次、Excel 行号和库存流水映射；失败只回滚当前 Sheet。库存仍由 `stock_movements.quantity_delta` 汇总，不直接维护余额。

部署此版本前，现有数据库必须执行 `npm run db:migrate`，以应用迁移 `002_purchase_excel_import`。

## 文档同步

- 后端 API、权限和数据库见 `docs/backend.md`
- 前端页面和交互见 `docs/frontend.md`
- 运行、测试和迁移说明见 `docs/other.md`
- 服务器日常更新、分叉处理、备份和回滚见 `docs/server-operations-guide.md`
- 私有 GitHub 仓库服务器更新见 `docs/server-update.md`
