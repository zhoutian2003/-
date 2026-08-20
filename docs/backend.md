# 后端说明

## 数据库

当前 schema 版本为 `inventory_value_transactions_v2`。迁移 `002_production_consumption_without_finished_inventory` 将制作记录的遗留目标字段改为可空，迁移 `002_raw_material_weight_ledger` 新增原材料记录、审计和重量流水表，迁移 `002_purchase_excel_import` 新增采购 Excel 导入批次与行映射，迁移 `003_supplier_raw_materials` 将历史原材料供货单位幂等回填到供应商主表。迁移记录保存在 `schema_migrations`；现有数据库升级前必须显式运行 `npm run db:migrate`，有待执行迁移时应用会停止启动，也不会自动删除旧表或历史记录。

核心表：

- `departments`：库房、电工组、液压组、行走组、布料组、其他。
- `users`：老板、各部门内置账号和员工独立账号，保存密码哈希、角色、部门归属和启用状态。
- `items`：普通商品主数据，按 `部门 + 品种类别 + 商品 + 规格 + 单位` 唯一。
- `stock_movements`：普通商品库存流水，新增 `department_id`、`related_department_id`、`flow_type`、`operator_user_id`。
- `purchase_import_batches`、`purchase_import_rows`：采购 Excel 的逐 Sheet 批次、SHA-256 指纹以及 Excel 行号到库存流水的追溯映射。
- `product_outbounds`、`product_outbound_components`：成品制作记录和普通商品耗用明细。兼容字段 `finished_good_id`、`target_department_id` 可空，新制作记录不再写入这两个字段。
- `product_outbound_drafts`、`product_outbound_draft_components`、`inventory_reservations`：待制作草稿、耗材和普通库存预占。
- `finished_goods`、`finished_good_movements`、`shipments`、`shipment_lines`：仅保留历史数据以兼容旧库和回滚；应用运行时不再读取或写入这些功能表。
- `raw_material_receipts`：原材料入库业务记录，保存 12 列业务字段及创建、修改人员快照。
- `raw_material_receipt_audits`：原材料记录创建和修改前后的不可变审计快照。
- `raw_material_weight_movements`：原材料重量流水；创建记录写入过磅入库重量，修改过磅重量时追加差额调整，并为未来出货扣重和冲正预留结构。

普通商品从库房调拨至其他部门时，会同步类别、名称、规格、单位、是否回收和备注；接收部门的最低库存保持本部门设置。调拨按来源部门的先进先出采购批次拆分流水，将对应供应商和成本金额写入接收部门，后续出库继续按该成本层计算。

确认成品制作时，会锁定并校验制作部门的普通库存，按 FIFO 成本层计算材料金额，写入负数普通库存流水和制作耗材明细。该事务不创建成品、不写成品流水，也不增加库房库存。草稿保存时预占库存，修改时重算，取消时释放，确认时消费预占。

## 权限

- `boss`：库存业务只读，可查看全公司普通库存、原材料清单、普通库存流水和成品制作记录；供应商管理按辅料供应商和原材料供应商两个独立条件分别展示并导出；制作记录返回材料成本并可导出；可管理员工独立账号。
- `warehouse`：库房账号，可采购入库、登记和修改原材料、直接使用或调拨普通商品；采购入库必须填写供应商，可读取已有供应商名称作为输入提示；成品制作相关接口返回 `403`。
- 其他部门账号：只能看和操作本部门普通库存，可直接使用、调拨给其他部门、登记成品制作。
- 商品维护接口按当前账号部门隔离，员工只能查看、保存和删除本部门商品。

库存写入接口都会拒绝老板账号。采购入库、原材料登记和修改接口会额外校验必须是库房账号；成品制作写入只允许非库房制作部门。原材料查询、历史和导出只允许老板或库房账号。

## API

- `GET /api/departments`
- `GET /api/users`，老板专用
- `POST /api/users`，老板专用，创建员工账号
- `PATCH /api/users/:id`，老板专用，修改员工姓名、部门和启用状态
- `POST /api/users/:id/password`，老板专用，重置员工密码
- `DELETE /api/users/:id`，老板专用，删除非内置员工账号；历史业务记录保留操作人姓名
- `GET /api/inventory?departmentId=...`
- `GET /api/suppliers`，仅库房账号，用于采购入库供应商名称提示，包含采购和原材料来源
- `POST /api/inbound/manual`
- `GET /api/inbound/import/template.xlsx`，仅库房账号下载标准十一列模板
- `POST /api/inbound/import/preview`，接收原始 XLS/XLSX 并返回全部工作表预览
- `POST /api/inbound/import/commit?sheetName=...`，重新校验并提交指定工作表；请求头携带预览指纹
- `GET /api/raw-material-receipts?startDate=...&endDate=...`，老板或库房账号
- `POST /api/raw-material-receipts`，仅库房账号
- `PUT /api/raw-material-receipts/:id`，仅库房账号
- `GET /api/raw-material-receipts/:id/history`，老板或库房账号
- `GET /api/export/raw-material-receipts.xlsx`，老板或库房账号，按当前日期范围导出
- `POST /api/inbound/taobao-manual`
- `POST /api/outbound`
- `POST /api/product-outbounds`
- `POST /api/product-outbound-drafts`
- `GET /api/product-outbound-drafts`
- `PATCH /api/product-outbound-drafts/:id`
- `POST /api/product-outbound-drafts/:id/confirm`
- `POST /api/product-outbound-drafts/:id/cancel`
- `GET /api/product-outbounds`
- `GET /api/export/product-outbounds.xlsx`，老板专用
- `GET /api/supplier-purchases`，老板专用，只返回库房采购入库
- `GET /api/export/supplier-purchases.xlsx`，老板专用，按当前年份和供应商筛选导出多工作表
- `GET /api/export/supplier-raw-materials.xlsx`，老板专用，按单个 `supplier` 和可重复的 `year` 参数导出原材料
- `GET /api/movements`，老板专用

`POST /api/inbound/manual` 的 `supplierName` 必填，缺失、空字符串或纯空格都会返回 `400`。后端按供应商名称复用或创建 `suppliers` 记录；若名称先由原材料建立，普通采购使用后会将来源提升为 `purchase`。历史普通采购的 `supplier_id=NULL` 不迁移。

`GET /api/supplier-purchases` 只读取库房部门的 `inbound / manual_inbound / purchase` 普通商品流水。历史空供应商返回 `supplierName=null`，由页面和导出显示为“未填写供应商”。导出接口支持重复的 `year`、`supplier` 参数以及 `includeMissing=1`。

原材料记录与普通商品采购库存仍相互独立，`supplier_name` 保存当次供货单位文本；创建和修改时会复用或创建 `source='other'` 的供应商记录，并在老板的供应商管理页面作为独立来源表展示。创建时按过磅重量追加 `inbound` 重量流水；编辑过磅重量时只追加差额 `adjustment` 流水，并保留修改前后快照。现有数据库升级时需运行 `npm run db:migrate` 应用 `002_raw_material_weight_ledger` 和 `003_supplier_raw_materials`。

采购 Excel 导入仅允许绑定库房部门的可写账号。服务端使用 ExcelJS 解析 `.xlsx`，使用 SheetJS 解析 BIFF2 至 BIFF8 `.xls`，两种格式复用同一套可见/隐藏 Sheet、表头、数据、业务属性和指纹校验；同一业务内容跨格式仍视为重复批次。损坏、密码保护或以 CSV、HTML、XML 伪装的 `.xls` 会整体拒绝，单 Sheet 数据错误则只作为该 Sheet 的结果返回。文件最大 10 MB，单个 Sheet 最多 5,000 行；每次提交开启独立事务，并由批次指纹唯一约束阻止并发重复导入。现有数据库升级时需运行 `npm run db:migrate` 应用 `002_purchase_excel_import`。

`POST /api/outbound`：

- `mode: "consume"`：直接使用，必须传 `usagePersonName`。
- `mode: "transfer"`：部门调拨，必须传 `toDepartmentId`。

`POST /api/product-outbounds`：

- 保存待制作草稿并预占当前账号所属部门的普通商品库存。
- `productName`、`projectName` 和 `finishedQuantity` 作为制作记录字段保留，不代表可发货库存。
- 确认后按 FIFO 扣减耗材并写入材料总成本；老板读取制作记录时可获得组件成本和总成本，其他角色不返回这些字段。
- 任一组件库存不足时整体回滚。

`/api/finished-goods/inventory`、`/api/shipments`、`/api/export/shipments.xlsx` 和 `/api/product-outbound-options` 已删除，访问返回 `404`。

## 测试

`server/api.test.ts` 覆盖：

- 部门和账号初始化
- 库房入库、部门禁止入库
- 多工作表 Excel 解析、权限、逐 Sheet 提交、防重与事务回滚
- 库房调拨给部门
- 部门直接使用库存
- 老板全局查看且禁止写入
- 成品制作草稿预占、修改、取消和确认
- 制作确认按 FIFO 扣减普通库存且不新增成品或库房库存
- 库房制作权限、老板只读权限和已删除接口
- 普通库存流水排除历史成品流水并保留历史普通发货流水
