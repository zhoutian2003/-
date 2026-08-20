import express, { type ErrorRequestHandler } from "express";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  clearSessionsForUser,
  getCurrentSession,
  login,
  loginWithToken,
  logout,
  requireAuth,
  requireRole,
  requireWritableUser,
  type AuthUser,
} from "./auth";
import { openDatabase, type DatabaseConfig } from "./db";
import {
  batchOutboundInputSchema,
  itemInputSchema,
  manualInboundInputSchema,
  outboundInputSchema,
  purchaseInboundUpdateInputSchema,
  productOutboundDraftInputSchema,
  rawMaterialReceiptFiltersSchema,
  rawMaterialReceiptInputSchema,
  recoverRecyclingRecordGroupInputSchema,
  recoverRecyclingRecordInputSchema,
  userInputSchema,
  userPasswordInputSchema,
  userUpdateInputSchema,
  type InventoryRow,
  type Movement,
  type RawMaterialReceipt,
  type RecyclingRecord,
  type SupplierPurchase,
} from "../shared/contracts";
import { movementFlowLabel } from "../src/movementFlow";
import {
  commitPurchaseImportSheet,
  createBatchOutbound,
  createUser,
  createManualInbound,
  createRawMaterialReceipt,
  createOutbound,
  cancelProductOutboundDraft,
  confirmProductOutboundDraft,
  createProductOutboundDraft,
  deleteItem,
  deleteItemCategory,
  deleteUser,
  isWarehouseDepartment,
  listDepartments,
  listDepartmentRecentInbounds,
  listDepartmentRecentOutbounds,
  listInventory,
  listInventoryFlow,
  listPurchaseInboundHistory,
  listItemCategories,
  listItems,
  listMovements,
  listProductOutboundDrafts,
  listProductOutbounds,
  listRawMaterialReceiptHistory,
  listRawMaterialReceipts,
  type ProductOutboundListFilters,
  listRecyclingRecords,
  listSupplierOptions,
  listSupplierPurchases,
  listUsagePeople,
  listUsers,
  recoverRecyclingRecord,
  recoverRecyclingRecordGroup,
  resetUserPassword,
  saveItem,
  updateProductOutboundDraft,
  updatePurchaseInbound,
  updateRawMaterialReceipt,
  updateUser,
} from "./modules";
import { previewPurchaseWorkbook } from "./purchaseImport";
import { AppError } from "./errors";
import { parseInput } from "./validation";
import {
  createXlsxBuffer,
  createXlsxWorkbookBuffer,
  inventoryColumns,
  inventoryExportRows,
  movementColumns,
  movementExportRows,
  productOutboundColumns,
  productOutboundExportRows,
  purchaseImportColumns,
  rawMaterialReceiptColumns,
  rawMaterialReceiptExportData,
  recyclingColumns,
  recyclingExportRows,
  supplierPurchaseColumns,
  supplierPurchaseExportRows,
} from "./xlsx";

type InventoryRecyclingFilter = "required" | "none";
type InventoryStatusFilter = "low" | "normal";
type MovementTypeFilter = Movement["movementType"];

export async function createApp(
  options: { database?: Partial<DatabaseConfig> } = {},
) {
  const db = await openDatabase(options.database);
  const app = express();

  app.set("trust proxy", 1);
  app.locals.db = db;
  app.use(express.json({ limit: "15mb" }));
  const excelBody = express.raw({
    type: [
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.ms-excel",
      "application/x-excel",
      "application/x-msexcel",
      "application/xls",
      "application/octet-stream",
    ],
    limit: "10mb",
  });

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.get("/api/auth/session", getCurrentSession);
  app.post("/api/auth/login", login);
  app.post("/api/auth/token", loginWithToken);
  app.post("/api/auth/logout", logout);

  app.use("/api", requireAuth);

  app.get("/api/departments", async (_req, res, next) => {
    try {
      res.json(await listDepartments(db));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/suppliers", async (req, res, next) => {
    try {
      const user = requireWritableUser(req);
      await requireWarehouseUser(db, user);
      res.json(await listSupplierOptions(db));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/users", async (req, res, next) => {
    try {
      requireBossUser(req);
      res.json(await listUsers(db));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/users", async (req, res, next) => {
    try {
      requireBossUser(req);
      res
        .status(201)
        .json(await createUser(db, parseInput(userInputSchema, req.body)));
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/users/:id", async (req, res, next) => {
    try {
      requireBossUser(req);
      const user = await updateUser(
        db,
        Number(req.params.id),
        parseInput(userUpdateInputSchema, req.body),
      );
      clearSessionsForUser(user.id);
      res.json(user);
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/users/:id/password", async (req, res, next) => {
    try {
      requireBossUser(req);
      const user = await resetUserPassword(
        db,
        Number(req.params.id),
        parseInput(userPasswordInputSchema, req.body),
      );
      clearSessionsForUser(user.id);
      res.json(user);
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/users/:id", async (req, res, next) => {
    try {
      requireBossUser(req);
      const result = await deleteUser(db, Number(req.params.id));
      clearSessionsForUser(result.id);
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/item-categories", async (_req, res, next) => {
    try {
      res.json(await listItemCategories(db));
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/item-categories/:id", async (req, res, next) => {
    try {
      requireWritableUser(req);
      res.json(await deleteItemCategory(db, Number(req.params.id)));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/items", async (req, res, next) => {
    try {
      res.json(
        await listItems(
          db,
          String(req.query.search ?? ""),
          departmentScope(req.authUser, req.query.departmentId),
        ),
      );
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/items", async (req, res, next) => {
    try {
      const user = requireWritableUser(req);
      res
        .status(201)
        .json(await saveItem(db, parseInput(itemInputSchema, req.body), user));
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/items/:id", async (req, res, next) => {
    try {
      const user = requireWritableUser(req);
      res.json(await deleteItem(db, Number(req.params.id), user));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/inventory", async (req, res, next) => {
    try {
      res.json(
        await listInventory(
          db,
          departmentScope(req.authUser, req.query.departmentId),
        ),
      );
    } catch (error) {
      next(error);
    }
  });

  app.get(
    "/api/inventory/:itemId/movements",
    requireRole("boss"),
    async (req, res, next) => {
      try {
        res.json(await listInventoryFlow(db, Number(req.params.itemId)));
      } catch (error) {
        next(error);
      }
    },
  );

  app.get("/api/usage-people", async (req, res, next) => {
    try {
      res.json(await listUsagePeople(db, String(req.query.search ?? "")));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/recycling-records", async (req, res, next) => {
    try {
      res.json(await listRecyclingRecords(db, req.authUser?.role === "boss"));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/recycling-records/:id/recover", async (req, res, next) => {
    try {
      const user = requireWritableUser(req);
      res.json(
        await recoverRecyclingRecord(
          db,
          Number(req.params.id),
          parseInput(recoverRecyclingRecordInputSchema, req.body),
          user.displayName,
        ),
      );
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/recycling-records/recover-group", async (req, res, next) => {
    try {
      const user = requireWritableUser(req);
      res.json(
        await recoverRecyclingRecordGroup(
          db,
          parseInput(recoverRecyclingRecordGroupInputSchema, req.body),
          user.displayName,
        ),
      );
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/inbound/manual", async (req, res, next) => {
    try {
      const user = requireWritableUser(req);
      await requireWarehouseUser(db, user);
      res
        .status(201)
        .json(
          await createManualInbound(
            db,
            parseInput(manualInboundInputSchema, req.body),
            user,
          ),
        );
    } catch (error) {
      next(error);
    }
  });

  app.put("/api/inbound/:id", async (req, res, next) => {
    try {
      const user = await requireWarehouseUser(db, requireWritableUser(req));
      res.json(
        await updatePurchaseInbound(
          db,
          Number(req.params.id),
          parseInput(purchaseInboundUpdateInputSchema, req.body),
          user,
        ),
      );
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/inbound/:id/history", async (req, res, next) => {
    try {
      const user = await requireWarehouseUser(db, requireWritableUser(req));
      res.set("Cache-Control", "no-store");
      res.json(
        await listPurchaseInboundHistory(
          db,
          Number(req.params.id),
          user.departmentId,
        ),
      );
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/inbound/recent", async (req, res, next) => {
    try {
      const user = await requireWarehouseUser(db, requireWritableUser(req));
      res.set("Cache-Control", "no-store");
      res.json(await listDepartmentRecentInbounds(db, user.departmentId));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/raw-material-receipts", async (req, res, next) => {
    try {
      await requireBossOrWarehouseReader(
        db,
        req.authUser,
        "只有库房或老板账号可以查看原材料清单",
      );
      res.json(
        await listRawMaterialReceipts(db, rawMaterialReceiptFilters(req)),
      );
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/raw-material-receipts", async (req, res, next) => {
    try {
      const user = requireWritableUser(req);
      await requireWarehouseUser(db, user);
      res
        .status(201)
        .json(
          await createRawMaterialReceipt(
            db,
            parseInput(rawMaterialReceiptInputSchema, req.body),
            user,
          ),
        );
    } catch (error) {
      next(error);
    }
  });

  app.put("/api/raw-material-receipts/:id", async (req, res, next) => {
    try {
      const user = requireWritableUser(req);
      await requireWarehouseUser(db, user);
      res.json(
        await updateRawMaterialReceipt(
          db,
          Number(req.params.id),
          parseInput(rawMaterialReceiptInputSchema, req.body),
          user,
        ),
      );
    } catch (error) {
      next(error);
    }
  });

  app.get(
    "/api/raw-material-receipts/:id/history",
    requireRole("boss"),
    async (req, res, next) => {
      try {
        res.json(
          await listRawMaterialReceiptHistory(db, Number(req.params.id)),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  app.get("/api/inbound/import/template.xlsx", async (req, res, next) => {
    try {
      const user = requireWritableUser(req);
      await requireWarehouseUser(db, user);
      sendXlsx(
        res,
        createXlsxBuffer("采购入库", purchaseImportColumns, []),
        "采购入库导入模板.xlsx",
      );
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/inbound/import/preview", excelBody, async (req, res, next) => {
    try {
      const user = requireWritableUser(req);
      await requireWarehouseUser(db, user);
      const workbook = importWorkbookRequest(req);
      res.json(
        await previewPurchaseWorkbook(db, workbook.buffer, workbook.filename),
      );
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/inbound/import/commit", excelBody, async (req, res, next) => {
    try {
      const user = requireWritableUser(req);
      await requireWarehouseUser(db, user);
      const workbook = importWorkbookRequest(req);
      const sheetName = singleText(req.query.sheetName);
      const expectedFingerprint = singleText(
        req.headers["x-import-fingerprint"],
      );
      if (!sheetName) throw new AppError(400, "请选择要导入的工作表");
      if (!expectedFingerprint)
        throw new AppError(400, "缺少预览指纹，请重新预览文件");

      const preview = await previewPurchaseWorkbook(
        db,
        workbook.buffer,
        workbook.filename,
      );
      const sheet = preview.sheets.find(
        (candidate) => candidate.sheetName === sheetName,
      );
      if (!sheet) throw new AppError(404, "工作表不存在，请重新预览文件");
      if (sheet.fingerprint !== expectedFingerprint)
        throw new AppError(409, "文件内容已变化，请重新预览后再导入");
      if (sheet.status === "duplicate")
        throw new AppError(409, "该工作表内容已经导入或与其他工作表重复");
      if (sheet.status !== "ready")
        throw new AppError(422, "工作表校验未通过", sheet.issues);

      res.status(201).json(
        await commitPurchaseImportSheet(
          db,
          {
            fingerprint: expectedFingerprint,
            originalFilename: workbook.filename,
            sheetName,
            rows: sheet.rows,
          },
          user,
        ),
      );
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/outbound", async (req, res, next) => {
    try {
      const user = requireWritableUser(req);
      res
        .status(201)
        .json(
          await createOutbound(
            db,
            parseInput(outboundInputSchema, req.body),
            user,
          ),
        );
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/outbound/batch", async (req, res, next) => {
    try {
      const user = requireWritableUser(req);
      res
        .status(201)
        .json(
          await createBatchOutbound(
            db,
            parseInput(batchOutboundInputSchema, req.body),
            user,
          ),
        );
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/outbound/recent", async (req, res, next) => {
    try {
      const user = await requireWarehouseUser(db, requireWritableUser(req));
      res.set("Cache-Control", "no-store");
      res.json(await listDepartmentRecentOutbounds(db, user.departmentId));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/product-outbounds", async (req, res, next) => {
    try {
      const user = requireWritableUser(req);
      await requireProductionDepartment(db, user);
      res
        .status(201)
        .json(
          await createProductOutboundDraft(
            db,
            parseInput(productOutboundDraftInputSchema, req.body),
            user,
          ),
        );
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/product-outbound-drafts", async (req, res, next) => {
    try {
      const user = requireWritableUser(req);
      await requireProductionDepartment(db, user);
      res
        .status(201)
        .json(
          await createProductOutboundDraft(
            db,
            parseInput(productOutboundDraftInputSchema, req.body),
            user,
          ),
        );
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/product-outbound-drafts", async (req, res, next) => {
    try {
      await requireProductionViewer(db, req.authUser);
      const departmentIds =
        req.authUser?.role === "boss"
          ? null
          : req.authUser?.departmentId
            ? [req.authUser.departmentId]
            : [];
      res.json(await listProductOutboundDrafts(db, departmentIds));
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/product-outbound-drafts/:id", async (req, res, next) => {
    try {
      const user = requireWritableUser(req);
      await requireProductionDepartment(db, user);
      res.json(
        await updateProductOutboundDraft(
          db,
          Number(req.params.id),
          parseInput(productOutboundDraftInputSchema, req.body),
          user,
        ),
      );
    } catch (error) {
      next(error);
    }
  });

  app.post(
    "/api/product-outbound-drafts/:id/confirm",
    async (req, res, next) => {
      try {
        const user = requireWritableUser(req);
        await requireProductionDepartment(db, user);
        res.json(
          await confirmProductOutboundDraft(db, Number(req.params.id), user),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  app.post(
    "/api/product-outbound-drafts/:id/cancel",
    async (req, res, next) => {
      try {
        const user = requireWritableUser(req);
        await requireProductionDepartment(db, user);
        res.json(
          await cancelProductOutboundDraft(db, Number(req.params.id), user),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  app.get("/api/product-outbounds", async (req, res, next) => {
    try {
      await requireProductionViewer(db, req.authUser);
      res.json(
        await listProductOutbounds(
          db,
          productOutboundListFilters(req),
          req.authUser?.role === "boss",
        ),
      );
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/movements", requireRole("boss"), async (_req, res, next) => {
    try {
      res.json(await listMovements(db));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/supplier-purchases", async (req, res, next) => {
    try {
      await requireBossOrWarehouseReader(
        db,
        req.authUser,
        "只有库房或老板账号可以查看供应商管理",
      );
      res.json((await listSupplierPurchases(db)) as SupplierPurchase[]);
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/export/inventory.xlsx", async (req, res, next) => {
    try {
      const departmentId = departmentScope(
        req.authUser,
        req.query.departmentId,
      );
      const inventoryRows = filterInventoryExportRows(
        (await listInventory(db, departmentId)) as InventoryRow[],
        req,
      );
      const departmentLabel = await inventoryExportDepartmentLabel(
        db,
        req.authUser,
        departmentId,
      );
      const workbook = createXlsxBuffer(
        "库存总览",
        inventoryColumns,
        inventoryExportRows(
          inventoryRows as unknown as Record<string, unknown>[],
        ),
      );
      sendXlsx(res, workbook, inventoryExportFilename(req, departmentLabel));
    } catch (error) {
      next(error);
    }
  });

  app.get(
    "/api/export/movements.xlsx",
    requireRole("boss"),
    async (req, res, next) => {
      try {
        const movementRows = filterMovementExportRows(
          (await listMovements(db)) as Movement[],
          req,
        );
        const workbook = createXlsxBuffer(
          "库存流水",
          movementColumns,
          movementExportRows(
            movementRows as unknown as Record<string, unknown>[],
          ),
        );
        sendXlsx(res, workbook, movementExportFilename(req));
      } catch (error) {
        next(error);
      }
    },
  );

  app.get("/api/export/supplier-purchases.xlsx", async (req, res, next) => {
    try {
      await requireBossOrWarehouseReader(
        db,
        req.authUser,
        "只有库房或老板账号可以导出供应商采购",
      );
      const rows = filterSupplierPurchaseExportRows(
        (await listSupplierPurchases(db)) as SupplierPurchase[],
        req,
      );
      const groups = groupSupplierPurchaseExportRows(rows);
      const workbook = createXlsxWorkbookBuffer(
        groups.length
          ? groups.map((group) => ({
              name: group.name,
              columns: supplierPurchaseColumns,
              rows: supplierPurchaseExportRows(group.rows),
            }))
          : [
              {
                name: "无数据",
                columns: supplierPurchaseColumns,
                rows: [],
              },
            ],
      );
      sendXlsx(res, workbook, supplierPurchaseExportFilename(req));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/export/supplier-raw-materials.xlsx", async (req, res, next) => {
    try {
      await requireBossOrWarehouseReader(
        db,
        req.authUser,
        "只有库房或老板账号可以导出供应商原材料",
      );
      const rows = filterSupplierRawMaterialExportRows(
        await listRawMaterialReceipts(db),
        req,
      );
      const suppliers = queryValues(req, "supplier")
        .map((value) => value.trim())
        .filter(Boolean);
      const groups =
        suppliers.length === 0 ? groupSupplierRawMaterialExportRows(rows) : [];
      const workbook =
        suppliers.length === 1
          ? rawMaterialWorkbook("原材料", rows)
          : createXlsxWorkbookBuffer(
              groups.length
                ? groups.map((group) =>
                    rawMaterialWorkbookSheet(group.name, group.rows),
                  )
                : [
                    {
                      name: "无数据",
                      columns: rawMaterialReceiptColumns,
                      rows: [],
                    },
                  ],
            );
      sendXlsx(res, workbook, supplierRawMaterialExportFilename(req));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/export/raw-material-receipts.xlsx", async (req, res, next) => {
    try {
      await requireBossOrWarehouseReader(
        db,
        req.authUser,
        "只有库房或老板账号可以导出原材料清单",
      );
      const filters = rawMaterialReceiptFilters(req);
      const rows = await listRawMaterialReceipts(db, filters);
      const workbook = rawMaterialWorkbook("原材料清单", rows);
      sendXlsx(res, workbook, rawMaterialReceiptExportFilename(filters));
    } catch (error) {
      next(error);
    }
  });

  app.get(
    "/api/export/product-outbounds.xlsx",
    requireRole("boss"),
    async (req, res, next) => {
      try {
        const filters = productOutboundListFilters(req);
        const productOutboundRows = await listProductOutbounds(
          db,
          filters,
          true,
        );
        const workbook = createXlsxBuffer(
          "成品制作记录",
          productOutboundColumns,
          productOutboundExportRows(
            productOutboundRows as unknown as Record<string, unknown>[],
          ),
        );
        sendXlsx(
          res,
          workbook,
          await productOutboundExportFilename(db, req, filters),
        );
      } catch (error) {
        next(error);
      }
    },
  );

  app.get(
    "/api/export/recycling-records.xlsx",
    requireRole("boss"),
    async (req, res, next) => {
      try {
        const recoveredRows = (
          (await listRecyclingRecords(db, true)) as RecyclingRecord[]
        ).filter((row) => row.recoveredAt);
        const recyclingRows = filterRecyclingExportRows(recoveredRows, req);
        const workbook = createXlsxBuffer(
          "回收流水",
          recyclingColumns,
          recyclingExportRows(
            recyclingRows as unknown as Record<string, unknown>[],
          ),
        );
        sendXlsx(res, workbook, recyclingExportFilename(req));
      } catch (error) {
        next(error);
      }
    },
  );

  const distDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "dist",
  );
  if (existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get(/^\/(?!api).*/, (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.use(errorHandler);
  return { app, db };
}

const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof AppError) {
    res
      .status(error.statusCode)
      .json({ error: error.message, details: error.details });
    return;
  }

  if (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    error.status === 413
  ) {
    res.status(413).json({ error: "Excel 文件不能超过 10 MB" });
    return;
  }

  console.error(error);
  res.status(500).json({ error: "服务器内部错误" });
};

function importWorkbookRequest(req: express.Request) {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0)
    throw new AppError(400, "请选择要导入的 Excel 文件");
  const encodedFilename = singleText(req.headers["x-file-name"]);
  if (!encodedFilename) throw new AppError(400, "缺少 Excel 文件名");
  let filename: string;
  try {
    filename = decodeURIComponent(encodedFilename);
  } catch {
    throw new AppError(400, "Excel 文件名编码不正确");
  }
  filename = path.basename(filename).trim();
  if (!/\.xlsx?$/i.test(filename))
    throw new AppError(400, "只支持 .xls 或 .xlsx 文件");
  if (filename.length > 255) throw new AppError(400, "Excel 文件名过长");
  return { buffer: req.body, filename };
}

function singleText(value: unknown) {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === "string" ? raw.trim() : "";
}

async function requireWarehouseUser(
  db: Awaited<ReturnType<typeof openDatabase>>,
  user: AuthUser,
): Promise<AuthUser & { departmentId: number }> {
  if (
    !user.departmentId ||
    !(await isWarehouseDepartment(db, user.departmentId))
  )
    throw new AppError(403, "只有库房账号可以执行该操作");
  return user as AuthUser & { departmentId: number };
}

async function requireProductionDepartment(
  db: Awaited<ReturnType<typeof openDatabase>>,
  user: AuthUser,
) {
  if (await isWarehouseDepartment(db, user.departmentId))
    throw new AppError(403, "库房部门不能使用成品制作功能");
}

async function requireProductionViewer(
  db: Awaited<ReturnType<typeof openDatabase>>,
  user: AuthUser | undefined,
) {
  if (!user) throw new AppError(401, "请先登录");
  if (user.role === "boss") return;
  await requireProductionDepartment(db, user);
}

async function requireBossOrWarehouseReader(
  db: Awaited<ReturnType<typeof openDatabase>>,
  user: AuthUser | undefined,
  forbiddenMessage: string,
) {
  if (!user) throw new AppError(401, "请先登录");
  if (user.role === "boss") return user;
  if (!(await isWarehouseDepartment(db, user.departmentId)))
    throw new AppError(403, forbiddenMessage);
  return user;
}

function requireBossUser(req: express.Request) {
  if (req.authUser?.role !== "boss")
    throw new AppError(403, "只有老板账号可以管理员工账号");
  return req.authUser;
}

function departmentScope(user: AuthUser | undefined, rawDepartmentId: unknown) {
  if (!user) throw new AppError(401, "请先登录");
  const requestedDepartmentId = optionalPositiveInteger(rawDepartmentId);
  if (user.role === "boss") return requestedDepartmentId;
  if (!user.departmentId) throw new AppError(403, "当前账号未绑定部门");
  if (requestedDepartmentId && requestedDepartmentId !== user.departmentId) {
    throw new AppError(403, "只能查看本部门库存");
  }
  return user.departmentId;
}

function optionalPositiveInteger(value: unknown) {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === undefined || raw === null || raw === "") return null;
  const number = Number(raw);
  if (!Number.isInteger(number) || number <= 0)
    throw new AppError(400, "部门参数不正确");
  return number;
}

function productOutboundListFilters(
  req: express.Request,
): ProductOutboundListFilters {
  const departmentIds = productOutboundDepartmentScope(
    req.authUser,
    req.query.departmentId,
  );
  const dates = queryValues(req, "date").filter(isYearFilter);
  return { departmentIds, dates };
}

function rawMaterialReceiptFilters(req: express.Request) {
  return parseInput(rawMaterialReceiptFiltersSchema, {
    startDate: queryValue(req, "startDate") || undefined,
    endDate: queryValue(req, "endDate") || undefined,
  });
}

function productOutboundDepartmentScope(
  user: AuthUser | undefined,
  rawDepartmentId: unknown,
) {
  if (!user) throw new AppError(401, "请先登录");
  const requestedDepartmentIds = positiveIntegersFromQuery(
    rawDepartmentId,
    "部门参数不正确",
  );
  if (user.role === "boss")
    return requestedDepartmentIds.length ? requestedDepartmentIds : null;
  if (!user.departmentId) throw new AppError(403, "当前账号未绑定部门");
  if (
    requestedDepartmentIds.length &&
    requestedDepartmentIds.some((id) => id !== user.departmentId)
  ) {
    throw new AppError(403, "只能查看本部门成品制作记录");
  }
  return [user.departmentId];
}

function positiveIntegersFromQuery(value: unknown, message: string) {
  const numbers = uniqueStringsFromQueryValue(value).map((item) =>
    Number(item),
  );
  if (numbers.some((number) => !Number.isInteger(number) || number <= 0))
    throw new AppError(400, message);
  return [...new Set(numbers)];
}

function isYearFilter(value: string) {
  return /^\d{4}$/.test(value);
}

function isMonthFilter(value: string) {
  return /^(0[1-9]|1[0-2])$/.test(value);
}

function sendXlsx(res: express.Response, workbook: Buffer, filename: string) {
  res.setHeader(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  );
  res.setHeader(
    "Content-Disposition",
    `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
  );
  res.send(workbook);
}

function filterInventoryExportRows(rows: InventoryRow[], req: express.Request) {
  const categories = new Set(queryValues(req, "category"));
  const recycling = new Set(
    queryValues(req, "recycling").filter(isInventoryRecyclingFilter),
  );
  const statuses = new Set(
    queryValues(req, "status").filter(isInventoryStatusFilter),
  );
  const filteredRows = rows.filter((row) => {
    if (categories.size > 0 && !categories.has(row.category.trim()))
      return false;

    const recyclingValue: InventoryRecyclingFilter = row.requiresRecycling
      ? "required"
      : "none";
    if (recycling.size > 0 && !recycling.has(recyclingValue)) return false;

    const statusValue: InventoryStatusFilter = row.lowStock ? "low" : "normal";
    if (statuses.size > 0 && !statuses.has(statusValue)) return false;

    return true;
  });

  return filterInventoryRowsBySearch(filteredRows, queryValue(req, "search"));
}

function filterMovementExportRows(rows: Movement[], req: express.Request) {
  const dates = new Set(queryValues(req, "date"));
  const departments = new Set(queryValues(req, "department"));
  const categories = new Set(queryValues(req, "category"));
  const types = new Set(queryValues(req, "type").filter(isMovementTypeFilter));
  const flows = new Set(queryValues(req, "flow"));

  return rows.filter((row) => {
    if (dates.size > 0 && !dateMatchesYearFilter(row.createdAt, dates))
      return false;
    if (departments.size > 0 && !departments.has(row.departmentName.trim()))
      return false;
    if (categories.size > 0 && !categories.has(row.category.trim()))
      return false;
    if (types.size > 0 && !types.has(row.movementType)) return false;
    if (flows.size > 0 && !flows.has(movementFlowLabel(row.flowType)))
      return false;
    return true;
  });
}

function filterSupplierPurchaseExportRows(
  rows: SupplierPurchase[],
  req: express.Request,
) {
  const years = new Set(queryValues(req, "year"));
  const months = new Set(queryValues(req, "month").filter(isMonthFilter));
  const supplierNames = new Set(
    queryValues(req, "supplier").map((value) => value.trim()),
  );
  const includeMissing = queryValue(req, "includeMissing") === "1";
  const hasSupplierFilter = supplierNames.size > 0 || includeMissing;

  return rows.filter((row) => {
    if (!dateMatchesYearFilter(row.purchasedAt, years)) return false;
    if (!dateMatchesMonthFilter(row.purchasedAt, months)) return false;
    if (!hasSupplierFilter) return true;
    const supplierName = row.supplierName?.trim();
    return supplierName ? supplierNames.has(supplierName) : includeMissing;
  });
}

function groupSupplierPurchaseExportRows(rows: SupplierPurchase[]) {
  const groups = new Map<
    string,
    { key: string; name: string; rows: SupplierPurchase[] }
  >();
  for (const row of rows) {
    const supplierName = row.supplierName?.trim();
    const key = supplierName ? `supplier:${supplierName}` : "missing";
    const group = groups.get(key) ?? {
      key,
      name: supplierName || "未填写供应商",
      rows: [],
    };
    group.rows.push(row);
    groups.set(key, group);
  }

  return Array.from(groups.values())
    .map((group) => ({
      ...group,
      rows: group.rows.sort((left, right) => {
        const dateOrder = right.purchasedAt.localeCompare(left.purchasedAt);
        return dateOrder || right.id - left.id;
      }),
    }))
    .sort((left, right) => {
      if (left.key === "missing") return 1;
      if (right.key === "missing") return -1;
      return left.name.localeCompare(right.name, "zh-CN");
    });
}

function filterSupplierRawMaterialExportRows(
  rows: RawMaterialReceipt[],
  req: express.Request,
) {
  const years = new Set(queryValues(req, "year").filter(isYearFilter));
  const months = new Set(queryValues(req, "month").filter(isMonthFilter));
  const suppliers = queryValues(req, "supplier")
    .map((value) => value.trim())
    .filter(Boolean);
  if (suppliers.length > 1)
    throw new AppError(400, "一次只能选择一家供应商导出原材料");
  const supplierName = suppliers[0] ?? "";

  return rows
    .filter(
      (row) =>
        dateMatchesYearFilter(row.receiptDate, years) &&
        dateMatchesMonthFilter(row.receiptDate, months),
    )
    .map((row) => ({
      ...row,
      groups: supplierName
        ? row.groups.filter(
            (group) => group.supplierName.trim() === supplierName,
          )
        : row.groups,
    }))
    .filter((row) => row.groups.length > 0);
}

function groupSupplierRawMaterialExportRows(rows: RawMaterialReceipt[]) {
  const groups = new Map<
    string,
    { key: string; name: string; rows: RawMaterialReceipt[] }
  >();
  for (const row of rows) {
    for (const supplierName of new Set(
      row.groups.map((group) => group.supplierName.trim()),
    )) {
      const key = supplierName ? `supplier:${supplierName}` : "missing";
      const group = groups.get(key) ?? {
        key,
        name: supplierName || "未填写供应商",
        rows: [],
      };
      group.rows.push({
        ...row,
        groups: row.groups.filter(
          (receiptGroup) => receiptGroup.supplierName.trim() === supplierName,
        ),
      });
      groups.set(key, group);
    }
  }

  return Array.from(groups.values())
    .map((group) => ({
      ...group,
      rows: group.rows.sort((left, right) => {
        const dateOrder = right.receiptDate.localeCompare(left.receiptDate);
        return dateOrder || right.id - left.id;
      }),
    }))
    .sort((left, right) => {
      if (left.key === "missing") return 1;
      if (right.key === "missing") return -1;
      return left.name.localeCompare(right.name, "zh-CN");
    });
}

function rawMaterialWorkbook(name: string, rows: RawMaterialReceipt[]) {
  const data = rawMaterialReceiptExportData(
    rows as unknown as Record<string, unknown>[],
  );
  return createXlsxBuffer(
    name,
    rawMaterialReceiptColumns,
    data.rows,
    data.merges,
  );
}

function rawMaterialWorkbookSheet(name: string, rows: RawMaterialReceipt[]) {
  const data = rawMaterialReceiptExportData(
    rows as unknown as Record<string, unknown>[],
  );
  return {
    name,
    columns: rawMaterialReceiptColumns,
    rows: data.rows,
    merges: data.merges,
  };
}

function filterRecyclingExportRows(
  rows: RecyclingRecord[],
  req: express.Request,
) {
  const outboundDates = new Set(queryValues(req, "outboundDate"));
  const recoveredDates = new Set(queryValues(req, "recoveredDate"));
  const categories = new Set(queryValues(req, "category"));
  const operators = new Set(queryValues(req, "operator"));

  return rows.filter((row) => {
    if (
      outboundDates.size > 0 &&
      !dateMatchesYearFilter(row.outboundAt, outboundDates)
    )
      return false;
    if (
      recoveredDates.size > 0 &&
      !dateMatchesYearFilter(row.recoveredAt, recoveredDates)
    )
      return false;
    if (categories.size > 0 && !categories.has(row.category.trim()))
      return false;
    if (operators.size > 0 && !operators.has(row.recoveryOperatorName.trim()))
      return false;
    return true;
  });
}

async function inventoryExportDepartmentLabel(
  db: Awaited<ReturnType<typeof openDatabase>>,
  user: AuthUser | undefined,
  departmentId: number | null,
) {
  if (user?.role !== "boss") return user?.departmentName || "本部门";
  if (!departmentId) return "全公司";
  const department = (await listDepartments(db)).find(
    (row) => row.id === departmentId,
  );
  return department?.name || `部门${departmentId}`;
}

function inventoryExportFilename(
  req: express.Request,
  departmentLabel: string,
) {
  const parts = [
    departmentLabel,
    joinedFilenamePart(queryValues(req, "category")),
    joinedFilenamePart(
      queryValues(req, "recycling").filter(isInventoryRecyclingFilter),
      inventoryRecyclingFilterLabel,
    ),
    joinedFilenamePart(
      queryValues(req, "status").filter(isInventoryStatusFilter),
      inventoryStatusFilterLabel,
    ),
    "库存总览",
  ];
  return xlsxFilename(parts, "库存总览");
}

function movementExportFilename(req: express.Request) {
  const parts = [
    joinedFilenamePart(queryValues(req, "date"), formatDateFilterLabel),
    joinedFilenamePart(queryValues(req, "department")),
    joinedFilenamePart(queryValues(req, "category")),
    joinedFilenamePart(
      queryValues(req, "type").filter(isMovementTypeFilter),
      movementTypeFilterLabel,
    ),
    joinedFilenamePart(queryValues(req, "flow")),
    "库存流水",
  ];
  return xlsxFilename(parts, "库存流水");
}

function supplierPurchaseExportFilename(req: express.Request) {
  const suppliers = queryValues(req, "supplier");
  if (queryValue(req, "includeMissing") === "1") suppliers.push("未填写供应商");
  return xlsxFilename(
    [
      joinedFilenamePart(queryValues(req, "year"), formatDateFilterLabel),
      joinedFilenamePart(
        queryValues(req, "month").filter(isMonthFilter),
        formatMonthFilterLabel,
      ),
      joinedFilenamePart(suppliers),
      "供应商采购统计",
    ],
    "供应商采购统计",
  );
}

function supplierRawMaterialExportFilename(req: express.Request) {
  return xlsxFilename(
    [
      joinedFilenamePart(queryValues(req, "year"), formatDateFilterLabel),
      joinedFilenamePart(
        queryValues(req, "month").filter(isMonthFilter),
        formatMonthFilterLabel,
      ),
      joinedFilenamePart(queryValues(req, "supplier")),
      "供应商原材料",
    ],
    "供应商原材料",
  );
}

function rawMaterialReceiptExportFilename(filters: {
  startDate?: string;
  endDate?: string;
}) {
  const range =
    filters.startDate && filters.endDate
      ? `${filters.startDate}至${filters.endDate}`
      : filters.startDate
        ? `${filters.startDate}起`
        : filters.endDate
          ? `截至${filters.endDate}`
          : "全部";
  return xlsxFilename([range, "原材料清单"], "原材料清单");
}

async function productOutboundExportFilename(
  db: Awaited<ReturnType<typeof openDatabase>>,
  req: express.Request,
  filters: ProductOutboundListFilters,
) {
  const departmentParts = await productOutboundDepartmentFilenameParts(
    db,
    filters.departmentIds,
  );
  const parts = [
    joinedFilenamePart(departmentParts),
    joinedFilenamePart(
      queryValues(req, "date").filter(isYearFilter),
      formatDateFilterLabel,
    ),
    "成品制作记录",
  ];
  return xlsxFilename(parts, "成品制作记录");
}

async function productOutboundDepartmentFilenameParts(
  db: Awaited<ReturnType<typeof openDatabase>>,
  departmentIds: number[] | null | undefined,
) {
  if (!departmentIds?.length) return [];
  const departments = await listDepartments(db);
  const departmentNamesById = new Map(
    departments.map((department) => [department.id, department.name]),
  );
  return departmentIds.map((id) => departmentNamesById.get(id) || `部门${id}`);
}

function recyclingExportFilename(req: express.Request) {
  const parts = [
    joinedFilenamePart(queryValues(req, "outboundDate"), formatDateFilterLabel),
    joinedFilenamePart(
      queryValues(req, "recoveredDate"),
      formatDateFilterLabel,
    ),
    joinedFilenamePart(queryValues(req, "category")),
    joinedFilenamePart(queryValues(req, "operator")),
    "回收流水",
  ];
  return xlsxFilename(parts, "回收流水");
}

function queryValue(req: express.Request, key: string) {
  return queryValues(req, key)[0] ?? "";
}

function queryValues(req: express.Request, key: string) {
  return uniqueStringsFromQueryValue(req.query[key]);
}

function uniqueStringsFromQueryValue(value: unknown): string[] {
  const values = flattenQueryValue(value)
    .flatMap((item) => item.split(","))
    .map((item) => item.trim())
    .filter(Boolean);
  return Array.from(new Set(values));
}

function flattenQueryValue(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(flattenQueryValue);
  return typeof value === "string" ? [value] : [];
}

function joinedFilenamePart<T extends string>(
  values: readonly T[],
  label: (value: T) => string = (value) => value,
) {
  if (!values.length) return "";
  return values.map(label).join("、");
}

function filterInventoryRowsBySearch(rows: InventoryRow[], rawQuery: string) {
  const query = normalizeSearchCompact(rawQuery);
  if (!query) return rows;

  return rows
    .map((row, index) => {
      const values = [
        row.category,
        row.name,
        row.sku,
        `${row.category}${row.name}`,
        `${row.name}${row.sku}`,
      ];
      const scores = values
        .map((value) => fuzzySearchScore(normalizeSearchCompact(value), query))
        .filter((score): score is number => score !== null);
      if (!scores.length) return null;
      return { row, score: Math.min(...scores), index };
    })
    .filter(
      (match): match is { row: InventoryRow; score: number; index: number } =>
        Boolean(match),
    )
    .sort((left, right) => left.score - right.score || left.index - right.index)
    .map((match) => match.row);
}

function dateMatchesYearFilter(
  rawDate: string | null | undefined,
  selectedValues: ReadonlySet<string>,
) {
  if (selectedValues.size === 0) return true;
  const year = dateYear(rawDate);
  if (!year) return false;
  for (const selectedValue of selectedValues) {
    if (/^\d{4}$/.test(selectedValue) && selectedValue === year) return true;
  }
  return false;
}

function dateMatchesMonthFilter(
  rawDate: string | null | undefined,
  selectedValues: ReadonlySet<string>,
) {
  return selectedValues.size === 0 || selectedValues.has(dateMonth(rawDate));
}

function dateYear(value: string | null | undefined) {
  const match = (value ?? "").trim().match(/^(\d{4})-\d{2}-\d{2}/);
  return match?.[1] ?? "";
}

function dateMonth(value: string | null | undefined) {
  const match = (value ?? "").trim().match(/^\d{4}-(0[1-9]|1[0-2])-\d{2}/);
  return match?.[1] ?? "";
}

function formatDateFilterLabel(value: string) {
  return /^\d{4}$/.test(value) ? `${value}年` : value;
}

function formatMonthFilterLabel(value: string) {
  return `${value}月`;
}

function normalizeSearchCompact(value: string) {
  return value.trim().toLocaleLowerCase("zh-CN").replace(/\s+/g, "");
}

function fuzzySearchScore(value: string, query: string): number | null {
  if (!value) return null;
  if (value === query) return 0;
  if (value.startsWith(query)) return 10 + (value.length - query.length) / 100;

  const includedAt = value.indexOf(query);
  if (includedAt >= 0)
    return 20 + includedAt + (value.length - query.length) / 100;
  return null;
}

function xlsxFilename(parts: readonly string[], fallback: string) {
  const normalizedParts = parts.map(safeFilenamePart).filter(Boolean);
  return `${normalizedParts.length ? normalizedParts.join("_") : fallback}.xlsx`;
}

function safeFilenamePart(value: string) {
  return value
    .trim()
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/g, "");
}

function isInventoryRecyclingFilter(
  value: string,
): value is InventoryRecyclingFilter {
  return value === "required" || value === "none";
}

function isInventoryStatusFilter(
  value: string,
): value is InventoryStatusFilter {
  return value === "low" || value === "normal";
}

function isMovementTypeFilter(value: string): value is MovementTypeFilter {
  return value === "inbound" || value === "outbound" || value === "adjustment";
}

function inventoryRecyclingFilterLabel(value: InventoryRecyclingFilter) {
  return value === "required" ? "需要回收" : "无需回收";
}

function inventoryStatusFilterLabel(value: InventoryStatusFilter) {
  return value === "low" ? "低库存" : "正常";
}

function movementTypeFilterLabel(value: MovementTypeFilter) {
  if (value === "inbound") return "入库";
  if (value === "outbound") return "出库";
  return "调整";
}
