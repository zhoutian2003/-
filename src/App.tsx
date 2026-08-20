import {
  Boxes,
  ChevronDown,
  Download,
  Factory,
  History,
  LogOut,
  PackageMinus,
  PackageOpen,
  PackagePlus,
  Recycle,
  RefreshCw,
  ScrollText,
  Settings2,
  UserCog,
  UserRound,
  Wrench,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { confirmRegistration } from "./confirmRegistration";
import { RawMaterialsView } from "./RawMaterialsView";
import {
  useWarehouseData,
  useWarehouseRefresh,
  type WarehouseView,
} from "./app/warehouseQueries";
import {
  BrandMark,
  Field,
  LoginScreen,
  NavButton,
  Notice,
  PasswordInput,
  Summary,
  ViewPane,
  type NavItem,
} from "./components/AppShell";
import { AutocompleteInput } from "./components/AutocompleteInput";
import {
  applyMovementFilters,
  applyRecyclingHistoryFilters,
  createEmptyMovementFilters,
  createEmptyRecyclingHistoryFilters,
  dateMatchesFilter,
  formatDateFilterLabel,
  getDateFilterOptions,
  getMovementTypeFilterOptions,
  getTextFilterOptions,
  movementFiltersEqual,
  movementTypeLabel,
  normalizeMovementFilters,
  normalizeRecyclingHistoryFilters,
  recyclingHistoryFiltersEqual,
  type MovementFilters,
  type RecyclingHistoryFilters,
} from "./flowFilters";
import {
  applyCategoryRecyclingFilters,
  applyInventoryFilters,
  applyInventorySearch,
  applyItemMasterSearch,
  createEmptyInventoryFilters,
  getInventoryCategoryFilterOptions,
  inventoryFiltersEqual,
  normalizeInventoryFilters,
  type InventoryFilters,
  type InventoryRecyclingFilter,
  type InventoryStatusFilter,
} from "./inventoryFilters";
import { movementFlowLabel } from "./movementFlow";
import { formatTwoDecimals } from "./numberFormat";
import { buildOutboundConfirmation } from "./outboundConfirmation";
import { PurchaseImportView } from "./PurchaseImportView";
import {
  formatQuantity,
  formatSignedQuantity,
  normalizeQuantity,
} from "./quantity";
import {
  groupPendingRecyclingRecords,
  type GroupedRecyclingRecord,
} from "./recyclingGroups";
import {
  applySupplierPurchaseFilters,
  applySupplierRawMaterialFilters,
  createEmptySupplierManagementFilters,
  missingSupplierKey,
  normalizeSupplierManagementFilters,
  supplierLabel,
  supplierNameFromKey,
  supplierManagementFiltersEqual,
  supplierPurchaseMonthOptions,
  supplierPurchaseSupplierOptions,
  supplierPurchaseYearOptions,
  supplierRawMaterialSupplierOptions,
  type SupplierManagementFilters,
} from "./supplierPurchases";
import type {
  CurrentUser,
  Department,
  DepartmentRecentInboundGroup,
  DepartmentRecentInboundRecord,
  DepartmentRecentOutboundRecord,
  InventoryFlowMovement,
  InventoryRow,
  Item,
  ItemCategory,
  ManagedUser,
  Movement,
  ProductOutbound,
  ProductOutboundDraft,
  PurchaseInboundAudit,
  RawMaterialReceipt,
  RecyclingRecord,
  SupplierOption,
  SupplierPurchase,
} from "./types";
import type {
  BatchOutboundInput,
  ItemInput,
  ManualInboundInput,
  OutboundInput,
  ProductOutboundDraftInput,
  PurchaseInboundUpdateInput,
  PurchaseSheetCommitResult,
  PurchaseWorkbookPreview,
  UserInput,
  UserUpdateInput,
} from "../shared/contracts";
import {
  formatRawMaterialWeight,
  maxRawMaterialWeightScale,
} from "../shared/contracts";

const navItems: NavItem[] = [
  { id: "inventory", label: "普通库存", icon: PackageOpen },
  {
    id: "manualInbound",
    label: "采购入库",
    icon: PackagePlus,
    warehouse: true,
    writable: true,
  },
  {
    id: "rawMaterials",
    label: "原材料清单",
    icon: Boxes,
    bossOrWarehouse: true,
  },
  { id: "outbound", label: "商品出库", icon: PackageMinus, writable: true },
  { id: "recycling", label: "待回收", icon: Recycle },
  { id: "productOutbound", label: "成品制作", icon: Wrench, production: true },
  { id: "items", label: "商品维护", icon: Settings2, writable: true },
  { id: "users", label: "员工账号", icon: UserCog, boss: true },
  {
    id: "suppliers",
    label: "供应商管理",
    icon: Factory,
    bossOrWarehouse: true,
  },
  { id: "movements", label: "库存流水", icon: ScrollText, boss: true },
];

const inventoryStatusOptions: Array<FilterOption<InventoryStatusFilter>> = [
  { value: "low", label: "低库存" },
  { value: "normal", label: "正常" },
];

const inventoryRecyclingOptions: Array<FilterOption<InventoryRecyclingFilter>> =
  [
    { value: "required", label: "需要回收" },
    { value: "none", label: "无需回收" },
  ];

const tablePageSize = 10;

export default function App() {
  const [view, setView] = useState<WarehouseView>("inventory");
  const [currentUser, setCurrentUser] = useState<CurrentUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [selectedDepartmentId, setSelectedDepartmentId] = useState<
    number | null
  >(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const queryClient = useQueryClient();
  const refreshWarehouseData = useWarehouseRefresh();
  const {
    departments,
    inventory,
    items,
    itemCategories,
    users,
    supplierOptions,
    supplierPurchases,
    recentInbounds,
    recentInboundsLoading,
    recentInboundsError,
    refetchRecentInbounds,
    recentOutbounds,
    recentOutboundsLoading,
    recentOutboundsError,
    refetchRecentOutbounds,
    supplierRawMaterials,
    movements,
    productOutbounds,
    productOutboundDrafts,
    recyclingRecords,
    queryError,
  } = useWarehouseData(currentUser, selectedDepartmentId, view);

  const warehouseDepartment = departments.find(
    (department) => department.isWarehouse,
  );
  const isBoss = currentUser?.role === "boss";
  const isWarehouse = Boolean(
    currentUser?.departmentName === "库房" ||
    (currentUser?.departmentId &&
      currentUser.departmentId === warehouseDepartment?.id),
  );

  const visibleNavItems = useMemo(
    () =>
      navItems.filter((item) => {
        if (item.boss && !isBoss) return false;
        if (item.warehouse && !isWarehouse) return false;
        if (item.production && isWarehouse && !isBoss) return false;
        if (item.bossOrWarehouse && !isBoss && !isWarehouse) return false;
        if (item.writable && isBoss) return false;
        return true;
      }),
    [isBoss, isWarehouse],
  );

  const currentViewLabel =
    visibleNavItems.find((item) => item.id === view)?.label ?? "普通库存";

  const runResult = async <T,>(action: () => Promise<T>, success: string) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const value = await action();
      if (success) setMessage(success);
      return { ok: true as const, value };
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
      return { ok: false as const };
    } finally {
      setBusy(false);
    }
  };

  const runAction = async (action: () => Promise<unknown>, success: string) =>
    (await runResult(action, success)).ok;

  useEffect(() => {
    let cancelled = false;
    api
      .session()
      .then(({ user }) => {
        if (!cancelled) setCurrentUser(user);
      })
      .catch(() => {
        if (!cancelled) setCurrentUser(null);
      })
      .finally(() => {
        if (!cancelled) setAuthLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!visibleNavItems.some((item) => item.id === view)) setView("inventory");
  }, [visibleNavItems, view]);

  const summaryItems = useMemo(() => {
    if (view === "inventory") {
      return [
        { label: "普通商品种类", value: inventory.length },
        {
          label: "普通库存件数",
          value: formatTwoDecimals(
            inventory.reduce((sum, row) => sum + row.stock, 0),
          ),
        },
        {
          label: "低库存种类",
          value: inventory.filter((row) => row.lowStock).length,
        },
        {
          label: "库存金额",
          value: formatAmount(
            inventory.reduce(
              (sum, row) => sum + row.stock * (row.inboundAveragePrice ?? 0),
              0,
            ),
          ),
        },
      ];
    }

    if (view === "recycling") {
      const pendingGroups = groupPendingRecyclingRecords(recyclingRecords);
      return [
        { label: "待回收商品种类", value: pendingGroups.length },
        {
          label: "待回收商品数量",
          value: pendingGroups.reduce((sum, group) => sum + group.quantity, 0),
        },
      ];
    }

    return [];
  }, [view, inventory, recyclingRecords]);

  const handleLogin = async (username: string, password: string) => {
    const { user } = await api.login(username, password);
    setCurrentUser(user);
    setSelectedDepartmentId(null);
    setView("inventory");
  };

  const handleLogout = () =>
    void runAction(async () => {
      await api.logout();
      queryClient.clear();
      setCurrentUser(null);
      setSelectedDepartmentId(null);
      setView("inventory");
    }, "");

  if (authLoading) {
    return (
      <div className="loginShell">
        <div className="loginPanel">
          <div className="loginBrand">
            <BrandMark />
            <div>
              <strong>库房管理</strong>
              <span>XX公司 · 正在加载</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!currentUser) return <LoginScreen onLogin={handleLogin} />;

  return (
    <div className="appShell">
      <aside className="sidebar">
        <div className="brand">
          <BrandMark />
          <div>
            <strong>库房管理系统</strong>
            <span>XX公司</span>
          </div>
        </div>
        <nav>
          {visibleNavItems.map((item) => (
            <NavButton
              key={item.id}
              item={item}
              active={view === item.id}
              onClick={() => setView(item.id)}
            />
          ))}
        </nav>
      </aside>

      <main>
        <header className="topbar">
          <div>
            <h1>{currentViewLabel}</h1>
          </div>
          <div className="topbarActions">
            {isBoss && (
              <select
                value={selectedDepartmentId ?? ""}
                onChange={(event) =>
                  setSelectedDepartmentId(
                    event.target.value ? Number(event.target.value) : null,
                  )
                }
              >
                <option value="">全公司</option>
                {departments.map((department) => (
                  <option key={department.id} value={department.id}>
                    {department.name}
                  </option>
                ))}
              </select>
            )}
            <div className="currentUser" title={roleLabel(currentUser)}>
              <UserRound size={16} />
              <span>{currentUser.displayName}</span>
              <strong>{roleLabel(currentUser)}</strong>
            </div>
            <button
              className="iconButton"
              onClick={() =>
                void runAction(() => refreshWarehouseData(), "已刷新")
              }
              title="刷新"
              disabled={busy}
            >
              <RefreshCw size={18} />
            </button>
            <button
              className="iconButton"
              onClick={handleLogout}
              title="退出登录"
              disabled={busy}
            >
              <LogOut size={18} />
            </button>
          </div>
        </header>

        {summaryItems.length > 0 && (
          <section className="summaryGrid" aria-label="库存摘要">
            {summaryItems.map((item) => (
              <Summary key={item.label} label={item.label} value={item.value} />
            ))}
          </section>
        )}

        {message && (
          <Notice tone="ok" message={message} onClose={() => setMessage("")} />
        )}
        {error && (
          <Notice tone="error" message={error} onClose={() => setError("")} />
        )}
        {!error && queryError && (
          <Notice
            tone="error"
            message={queryError}
            onClose={() => void refreshWarehouseData()}
          />
        )}

        <ViewPane active={view === "inventory"}>
          <InventoryView
            inventory={inventory}
            selectedDepartmentId={selectedDepartmentId}
            canViewFlow={Boolean(isBoss)}
          />
        </ViewPane>
        <ViewPane active={view === "manualInbound"}>
          <ManualInboundView
            items={items}
            categories={itemCategories}
            suppliers={supplierOptions}
            recentInboundGroups={recentInbounds}
            recentInboundLoading={recentInboundsLoading}
            recentInboundError={recentInboundsError}
            onRefreshRecentInbounds={() => refetchRecentInbounds()}
            onSubmit={(payload) =>
              runAction(async () => {
                await api.manualInbound(payload);
                await refreshWarehouseData([
                  "inventory",
                  "items",
                  "itemCategories",
                  "supplierOptions",
                  "supplierPurchases",
                  "recentInbounds",
                  "movements",
                ]);
              }, "入库已登记到库房")
            }
            onUpdate={(id, payload) =>
              runAction(async () => {
                await api.updatePurchaseInbound(id, payload);
                await refreshWarehouseData([
                  "inventory",
                  "items",
                  "itemCategories",
                  "supplierOptions",
                  "supplierPurchases",
                  "recentInbounds",
                  "movements",
                ]);
              }, "采购入库记录已修改")
            }
            onLoadHistory={(id) => api.purchaseInboundHistory(id)}
            onDownloadTemplate={() =>
              runAction(() => api.downloadPurchaseImportTemplate(), "")
            }
            onPreviewImport={async (file) => {
              const result = await runResult(
                () => api.previewPurchaseWorkbook(file),
                "",
              );
              return result.ok ? result.value : null;
            }}
            onCommitImportSheet={async (file, sheetName, fingerprint) => {
              const result = await runResult(async () => {
                const committed = await api.commitPurchaseImportSheet(
                  file,
                  sheetName,
                  fingerprint,
                );
                await refreshWarehouseData([
                  "inventory",
                  "items",
                  "itemCategories",
                  "supplierOptions",
                  "supplierPurchases",
                  "recentInbounds",
                  "movements",
                ]);
                return committed;
              }, `工作表“${sheetName}”已导入`);
              return result.ok ? result.value : null;
            }}
            busy={busy}
          />
        </ViewPane>
        <ViewPane active={view === "rawMaterials"}>
          <RawMaterialsView
            active={view === "rawMaterials"}
            canEdit={isWarehouse && !isBoss}
            canViewHistory={Boolean(isBoss)}
            busy={busy}
            onCreate={(payload) =>
              runAction(
                () => api.createRawMaterialReceipt(payload),
                "原材料入库已登记",
              )
            }
            onUpdate={(id, payload) =>
              runAction(
                () => api.updateRawMaterialReceipt(id, payload),
                "原材料记录已更新",
              )
            }
          />
        </ViewPane>
        <ViewPane active={view === "outbound"}>
          <OutboundPage
            inventory={inventory}
            departments={departments}
            currentUser={currentUser}
            recentOutbounds={recentOutbounds}
            recentOutboundsLoading={recentOutboundsLoading}
            recentOutboundsError={recentOutboundsError}
            onRefreshRecentOutbounds={() => refetchRecentOutbounds()}
            onSubmit={(payload) =>
              runAction(async () => {
                await api.outbound(payload);
                await refreshWarehouseData([
                  "inventory",
                  "items",
                  "recyclingRecords",
                  "movements",
                  "recentOutbounds",
                ]);
              }, "商品出库已登记")
            }
            onBatchSubmit={(payload) =>
              runAction(async () => {
                await api.batchOutbound(payload);
                await refreshWarehouseData([
                  "inventory",
                  "items",
                  "recyclingRecords",
                  "movements",
                  "recentOutbounds",
                ]);
              }, "批量出库已登记")
            }
            busy={busy}
          />
        </ViewPane>
        <ViewPane active={view === "recycling"}>
          <RecyclingView
            records={recyclingRecords}
            canRecover={!isBoss}
            canExport={isBoss}
            onRecover={(recordIds, recoveredAt, quantity) =>
              runAction(async () => {
                await api.recoverRecyclingRecordGroup(
                  recordIds,
                  recoveredAt,
                  quantity,
                );
                await refreshWarehouseData(["recyclingRecords"]);
              }, "回收已登记")
            }
            busy={busy}
          />
        </ViewPane>
        <ViewPane active={view === "productOutbound"}>
          <ProductOutboundView
            inventory={inventory}
            productOutbounds={productOutbounds}
            drafts={productOutboundDrafts}
            canCreate={!isBoss}
            canManageHistory={isBoss}
            onUpdate={(id, payload) =>
              runAction(async () => {
                await api.updateProductOutboundDraft(id, payload);
                await refreshWarehouseData([
                  "inventory",
                  "productOutboundDrafts",
                ]);
              }, "待制作记录已更新")
            }
            onConfirm={(id) =>
              runAction(async () => {
                await api.confirmProductOutboundDraft(id);
                await refreshWarehouseData([
                  "inventory",
                  "items",
                  "productOutbounds",
                  "productOutboundDrafts",
                  "movements",
                ]);
              }, "成品制作已确认，所用库存已扣减")
            }
            onCancel={(id) =>
              runAction(async () => {
                await api.cancelProductOutboundDraft(id);
                await refreshWarehouseData([
                  "inventory",
                  "productOutboundDrafts",
                ]);
              }, "待制作记录已取消")
            }
            onSubmit={(payload) =>
              runAction(async () => {
                await api.createProductOutboundDraft(payload);
                await refreshWarehouseData([
                  "inventory",
                  "items",
                  "productOutbounds",
                  "productOutboundDrafts",
                  "movements",
                ]);
              }, "待制作记录已保存")
            }
            busy={busy}
          />
        </ViewPane>
        <ViewPane active={view === "items"}>
          <ItemsView
            items={items}
            inventory={inventory}
            onSaveChanges={(payloads) =>
              runAction(async () => {
                await Promise.all(
                  payloads.map((payload) => api.saveItem(payload)),
                );
                await refreshWarehouseData(["items", "inventory"]);
              }, "商品已保存")
            }
            onDelete={(id) =>
              runAction(async () => {
                await api.deleteItem(id);
                await refreshWarehouseData(["items", "inventory"]);
              }, "商品已删除")
            }
            busy={busy}
          />
        </ViewPane>
        <ViewPane active={view === "users"}>
          <UserManagementView
            users={users}
            departments={departments}
            onCreate={(payload) =>
              runAction(async () => {
                await api.createUser(payload);
                await refreshWarehouseData(["users"]);
              }, "员工账号已创建")
            }
            onUpdate={(id, payload) =>
              runAction(async () => {
                await api.updateUser(id, payload);
                await refreshWarehouseData(["users"]);
              }, "员工账号已保存")
            }
            onResetPassword={(id, password) =>
              runAction(async () => {
                await api.resetUserPassword(id, password);
                await refreshWarehouseData(["users"]);
              }, "员工密码已重置")
            }
            onDelete={(id) =>
              runAction(async () => {
                await api.deleteUser(id);
                await refreshWarehouseData(["users"]);
              }, "员工账号已删除")
            }
            busy={busy}
          />
        </ViewPane>
        <ViewPane active={view === "suppliers"}>
          <SupplierManagementView
            purchases={supplierPurchases}
            rawMaterials={supplierRawMaterials}
          />
        </ViewPane>
        <ViewPane active={view === "movements"}>
          <MovementsView movements={movements} />
        </ViewPane>
      </main>
    </div>
  );
}

export function InventoryView({
  inventory,
  selectedDepartmentId,
  canViewFlow,
}: {
  inventory: InventoryRow[];
  selectedDepartmentId: number | null;
  canViewFlow: boolean;
}) {
  const [filters, setFilters] = useState<InventoryFilters>(
    createEmptyInventoryFilters,
  );
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<InventoryRow | null>(null);
  const categoryOptions = useMemo(
    () => getInventoryCategoryFilterOptions(inventory),
    [inventory],
  );
  const categoryFilterOptions = useMemo(
    () =>
      categoryOptions.map((category) => ({ value: category, label: category })),
    [categoryOptions],
  );

  useEffect(() => {
    setFilters((current) => {
      const normalized = normalizeInventoryFilters(current, categoryOptions);
      return inventoryFiltersEqual(current, normalized) ? current : normalized;
    });
  }, [categoryOptions]);

  const filteredInventory = useMemo(
    () =>
      applyInventorySearch(applyInventoryFilters(inventory, filters), search),
    [inventory, filters, search],
  );
  const inventoryPage = usePaginatedRows(filteredInventory);
  const exportUrl = buildExportUrl("/api/export/inventory.xlsx", [
    ["departmentId", selectedDepartmentId],
    ["search", search.trim()],
    ...queryParams("category", filters.categories),
    ...queryParams("recycling", filters.recycling),
    ...queryParams("status", filters.statuses),
  ]);

  return (
    <section className="panel">
      <PanelTitle title="普通商品库存" exportUrl={exportUrl}>
        <input
          className="tableSearchInput"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="搜索商品/规格"
          aria-label="搜索普通商品库存"
        />
      </PanelTitle>
      <div className="tableWrap">
        <table className="inventoryTable">
          <colgroup>
            <col className="inventoryCategoryColumn" />
            <col className="inventoryItemColumn" />
            <col className="inventorySkuColumn" />
            <col className="inventoryStockColumn" />
            <col className="inventoryUnitColumn" />
            <col className="inventoryPriceColumn" />
            <col className="inventoryStatusColumn" />
            <col className="inventoryRecyclingColumn" />
          </colgroup>
          <thead>
            <tr>
              <FilterHeader
                label="品种类别"
                options={categoryFilterOptions}
                selectedValues={filters.categories}
                onChange={(categories) =>
                  setFilters((current) => ({ ...current, categories }))
                }
              />
              <th>商品</th>
              <th>规格</th>
              <th>库存</th>
              <th>单位</th>
              <th>均价</th>
              <FilterHeader
                label="状态"
                options={inventoryStatusOptions}
                selectedValues={filters.statuses}
                onChange={(statuses) =>
                  setFilters((current) => ({ ...current, statuses }))
                }
              />
              <FilterHeader
                label="回收"
                options={inventoryRecyclingOptions}
                selectedValues={filters.recycling}
                onChange={(recycling) =>
                  setFilters((current) => ({ ...current, recycling }))
                }
              />
            </tr>
          </thead>
          <tbody>
            {inventoryPage.rows.map((row) => (
              <tr
                key={`${row.departmentId ?? "all"}-${row.id}`}
                className={canViewFlow ? "inventoryFlowRow" : undefined}
                tabIndex={canViewFlow ? 0 : undefined}
                onClick={canViewFlow ? () => setSelected(row) : undefined}
                onKeyDown={
                  canViewFlow
                    ? (event) => activateRow(event, () => setSelected(row))
                    : undefined
                }
                aria-label={
                  canViewFlow ? `查看${row.name}商品库存流水` : undefined
                }
              >
                <td>{row.category || "-"}</td>
                <td>{row.name}</td>
                <td>{row.sku || "-"}</td>
                <td
                  className={
                    row.availableStock <= row.minStock
                      ? "negative number"
                      : "number"
                  }
                >
                  <span>{formatTwoDecimals(row.stock)}</span>
                  {row.reservedStock > 0 && (
                    <small className="mutedText">
                      预留 {formatTwoDecimals(row.reservedStock)}，可用{" "}
                      {formatTwoDecimals(row.availableStock)}
                    </small>
                  )}
                </td>
                <td>{row.unit}</td>
                <td className="number">
                  {formatAmount(row.inboundAveragePrice)}
                </td>
                <td>
                  <span className={`badge ${row.lowStock ? "warn" : "ok"}`}>
                    {row.lowStock ? "低库存" : "正常"}
                  </span>
                </td>
                <td>{row.requiresRecycling ? "需要" : "无需"}</td>
              </tr>
            ))}
            {!filteredInventory.length && <EmptyRow colSpan={8} compact />}
            <PlaceholderRows
              count={inventoryPage.placeholderCount}
              colSpan={8}
            />
          </tbody>
        </table>
      </div>
      <PaginationBar pagination={inventoryPage} />
      {canViewFlow && selected && (
        <InventoryFlowDialog
          selected={selected}
          onClose={() => setSelected(null)}
        />
      )}
    </section>
  );
}

function InventoryFlowDialog({
  selected,
  onClose,
}: {
  selected: InventoryRow;
  onClose: () => void;
}) {
  const flowQuery = useQuery({
    queryKey: ["inventoryFlow", selected.id],
    queryFn: () => api.inventoryFlow(selected.id),
  });
  const movements = flowQuery.data?.movements ?? [];
  const movementPage = usePaginatedRows(movements);

  return (
    <div className="rawMaterialDialogBackdrop" onMouseDown={onClose}>
      <section
        className="rawMaterialDialog inventoryFlowDialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="inventory-flow-dialog-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="rawMaterialDialogTitle">
          <div>
            <h2 id="inventory-flow-dialog-title">商品库存流水</h2>
            <p>
              {selected.category || "未分类"} · {selected.name} ·{" "}
              {selected.sku || "无规格"} · {selected.unit || "无单位"}
            </p>
          </div>
          <button
            type="button"
            className="iconButton"
            onClick={onClose}
            aria-label="关闭商品库存流水"
          >
            <X size={18} />
          </button>
        </div>

        {flowQuery.isLoading && (
          <p className="inventoryFlowState">正在加载商品库存流水…</p>
        )}
        {flowQuery.error && (
          <p className="formError inventoryFlowState">商品库存流水加载失败</p>
        )}
        {flowQuery.data && (
          <>
            <div className="inventoryFlowSummaryGrid">
              <Summary
                label="公司总库存"
                value={`${formatQuantity(flowQuery.data.totalStock)} ${flowQuery.data.item.unit}`}
              />
              <Summary
                label="预留库存"
                value={`${formatQuantity(flowQuery.data.totalReservedStock)} ${flowQuery.data.item.unit}`}
              />
              <Summary
                label="公司可用库存"
                value={`${formatQuantity(flowQuery.data.totalAvailableStock)} ${flowQuery.data.item.unit}`}
              />
              <Summary
                label="涉及部门"
                value={String(flowQuery.data.departments.length)}
              />
            </div>

            {flowQuery.data.recyclingStatus === "mixed" && (
              <p className="inventoryFlowWarning">
                同一商品在不同部门的回收属性不一致，请核对下方部门设置。
              </p>
            )}

            <div className="inventoryFlowSection">
              <h3>各部门当前库存</h3>
              <div className="tableWrap">
                <table className="inventoryFlowDepartmentsTable">
                  <thead>
                    <tr>
                      <th>部门</th>
                      <th>库存</th>
                      <th>预留</th>
                      <th>可用</th>
                      <th>回收属性</th>
                    </tr>
                  </thead>
                  <tbody>
                    {flowQuery.data.departments.map((department) => (
                      <tr key={department.itemId}>
                        <td>{department.departmentName}</td>
                        <td className="number">
                          {formatQuantity(department.stock)}
                        </td>
                        <td className="number">
                          {formatQuantity(department.reservedStock)}
                        </td>
                        <td className="number">
                          {formatQuantity(department.availableStock)}
                        </td>
                        <td>
                          {department.requiresRecycling ? "需要" : "无需"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="inventoryFlowSection">
              <h3>完整流转记录</h3>
              <div className="tableWrap">
                <table className="inventoryFlowMovementsTable">
                  <thead>
                    <tr>
                      <th>日期</th>
                      <th>部门</th>
                      <th>类型</th>
                      <th>业务</th>
                      <th>数量变化</th>
                      <th>公司结存</th>
                      <th>供应商/关联信息</th>
                      <th>成本流转</th>
                      <th>操作人</th>
                      <th>备注</th>
                    </tr>
                  </thead>
                  <tbody>
                    {movementPage.rows.map((movement) => (
                      <tr key={movement.rowKey}>
                        <td className="nowrapCell">
                          {displayDate(movement.createdAt)}
                        </td>
                        <td>{movement.departmentName}</td>
                        <td>{movementTypeLabel(movement.movementType)}</td>
                        <td>{movementFlowLabel(movement.flowType)}</td>
                        <td
                          className={
                            movement.quantityDelta > 0
                              ? "positive number"
                              : "negative number"
                          }
                        >
                          {formatSignedQuantity(
                            movement.quantityDelta,
                            movement.sourceQuantity,
                          )}
                        </td>
                        <td className="number">
                          {formatQuantity(movement.companyStockAfter)}
                        </td>
                        <td>{inventoryMovementContextLabel(movement)}</td>
                        <td
                          className={
                            movement.amount !== null && movement.amount > 0
                              ? "positive number"
                              : movement.amount !== null && movement.amount < 0
                                ? "negative number"
                                : "number"
                          }
                        >
                          {movementCostLabel(
                            movement.amount,
                            movement.costStatus,
                          )}
                        </td>
                        <td>{movement.operatorName || "-"}</td>
                        <td>{movementNotesLabel(movement)}</td>
                      </tr>
                    ))}
                    {!movements.length && <EmptyRow colSpan={10} compact />}
                    <PlaceholderRows
                      count={movementPage.placeholderCount}
                      colSpan={10}
                    />
                  </tbody>
                </table>
              </div>
              <PaginationBar pagination={movementPage} />
            </div>
          </>
        )}
      </section>
    </div>
  );
}

export function ManualInboundView({
  items,
  categories,
  suppliers,
  recentInboundGroups,
  recentInboundLoading,
  recentInboundError,
  onRefreshRecentInbounds,
  onSubmit,
  onUpdate,
  onLoadHistory,
  onDownloadTemplate,
  onPreviewImport,
  onCommitImportSheet,
  busy,
}: {
  items: Item[];
  categories: ItemCategory[];
  suppliers: SupplierOption[];
  recentInboundGroups: DepartmentRecentInboundGroup[];
  recentInboundLoading: boolean;
  recentInboundError: string;
  onRefreshRecentInbounds: () => Promise<unknown>;
  onSubmit: (payload: ManualInboundInput) => Promise<boolean>;
  onUpdate: (
    id: number,
    payload: PurchaseInboundUpdateInput,
  ) => Promise<boolean>;
  onLoadHistory: (id: number) => Promise<PurchaseInboundAudit[]>;
  onDownloadTemplate: () => Promise<unknown>;
  onPreviewImport: (file: File) => Promise<PurchaseWorkbookPreview | null>;
  onCommitImportSheet: (
    file: File,
    sheetName: string,
    fingerprint: string,
  ) => Promise<PurchaseSheetCommitResult | null>;
  busy: boolean;
}) {
  const [form, setForm] = useState(createManualInboundFormState);
  const [mode, setMode] = useState<"single" | "excel">("single");
  const [priceSource, setPriceSource] =
    useState<ManualInboundPriceSource>(null);
  const [selectedInbound, setSelectedInbound] =
    useState<DepartmentRecentInboundRecord | null>(null);
  const [editForm, setEditForm] = useState(createPurchaseInboundEditFormState);
  const [editPriceSource, setEditPriceSource] =
    useState<ManualInboundPriceSource>(null);
  const historyQuery = useQuery({
    queryKey: ["purchaseInboundHistory", selectedInbound?.id],
    queryFn: () => onLoadHistory(selectedInbound!.id),
    enabled: selectedInbound !== null,
  });
  const queryClient = useQueryClient();

  const updatePriceField = (
    source: Exclude<ManualInboundPriceSource, null>,
    value: string,
  ) => {
    setPriceSource(source);
    setForm((current) => {
      if (value.trim() === "") {
        return { ...current, unitPrice: "", totalAmount: "" };
      }

      const enteredValue = parseNonNegativeMoney(value);
      const quantity = current.quantity;
      if (source === "unitPrice") {
        return {
          ...current,
          unitPrice: value,
          totalAmount:
            enteredValue === null || quantity <= 0
              ? ""
              : formatCalculatedMoney(enteredValue * quantity),
        };
      }
      return {
        ...current,
        totalAmount: value,
        unitPrice:
          enteredValue === null || quantity <= 0
            ? ""
            : formatCalculatedMoney(enteredValue / quantity),
      };
    });
  };

  const updateQuantity = (quantity: number) => {
    setForm((current) => {
      if (priceSource === "unitPrice") {
        const unitPrice = parseNonNegativeMoney(current.unitPrice);
        return {
          ...current,
          quantity,
          totalAmount:
            unitPrice === null || quantity <= 0
              ? ""
              : formatCalculatedMoney(unitPrice * quantity),
        };
      }
      if (priceSource === "totalAmount") {
        const totalAmount = parseNonNegativeMoney(current.totalAmount);
        return {
          ...current,
          quantity,
          unitPrice:
            totalAmount === null || quantity <= 0
              ? ""
              : formatCalculatedMoney(totalAmount / quantity),
        };
      }
      return { ...current, quantity };
    });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (
      !confirmRegistration(
        `确认登记入库：${form.itemName}，数量 ${form.quantity}${form.unit || ""}，单价 ${form.unitPrice} 元，金额 ${form.totalAmount} 元，供应商：${form.supplierName}，回收属性：${form.requiresRecycling ? "需要回收" : "无需回收"}？`,
      )
    )
      return;
    const ok = await onSubmit({
      category: form.category,
      itemName: form.itemName,
      sku: form.sku,
      unit: form.unit,
      quantity: form.quantity,
      unitPrice: Number(form.unitPrice),
      supplierName: form.supplierName,
      totalAmount: Number(form.totalAmount),
      purchasedAt: form.purchasedAt,
      requiresRecycling: form.requiresRecycling,
      notes: form.notes,
    });
    if (ok) {
      setForm(createManualInboundFormState());
      setPriceSource(null);
    }
  };

  const openInboundEditor = (record: DepartmentRecentInboundRecord) => {
    if (!record.canEdit) return;
    setSelectedInbound(record);
    setEditForm(createPurchaseInboundEditFormState(record));
    setEditPriceSource(null);
  };

  const updateEditPriceField = (
    source: Exclude<ManualInboundPriceSource, null>,
    value: string,
  ) => {
    setEditPriceSource(source);
    setEditForm((current) => updateInboundPriceValues(current, source, value));
  };

  const updateEditQuantity = (quantity: number) => {
    setEditForm((current) =>
      updateInboundQuantityValues(current, editPriceSource, quantity),
    );
  };

  const submitEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedInbound) return;
    const matchingItem = items.find(
      (item) =>
        item.category === editForm.category.trim() &&
        item.name === editForm.itemName.trim() &&
        item.sku === editForm.sku.trim() &&
        item.unit === editForm.unit.trim(),
    );
    if (
      !confirmRegistration(
        `确认修改采购入库：${selectedInbound.itemName} → ${editForm.itemName}，数量 ${recentInboundQuantity(selectedInbound)} → ${editForm.quantity}${editForm.unit || ""}，金额 ${recentInboundAmount(selectedInbound)} → ￥${editForm.totalAmount}；修改原因：${editForm.changeReason}？`,
      )
    )
      return;
    const ok = await onUpdate(selectedInbound.id, {
      itemId: matchingItem?.id,
      category: editForm.category,
      itemName: editForm.itemName,
      sku: editForm.sku,
      unit: editForm.unit,
      quantity: editForm.quantity,
      unitPrice: Number(editForm.unitPrice),
      supplierName: editForm.supplierName,
      totalAmount: Number(editForm.totalAmount),
      purchasedAt: editForm.purchasedAt,
      requiresRecycling: editForm.requiresRecycling,
      notes: editForm.notes,
      changeReason: editForm.changeReason,
    });
    if (!ok) return;
    await queryClient.invalidateQueries({
      queryKey: ["purchaseInboundHistory", selectedInbound.id],
    });
    setSelectedInbound(null);
  };

  return (
    <>
      <section className="panel">
        <h2>采购入库到库房</h2>
        <div
          className="inboundModeTabs"
          role="tablist"
          aria-label="采购入库方式"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "single"}
            className={mode === "single" ? "active" : ""}
            onClick={() => setMode("single")}
          >
            单笔入库
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "excel"}
            className={mode === "excel" ? "active" : ""}
            onClick={() => setMode("excel")}
          >
            Excel 批量导入
          </button>
        </div>
        {mode === "single" ? (
          <form className="stack" onSubmit={submit}>
            <div className="formGrid">
              <Field label="品种类别">
                <AutocompleteInput
                  options={categories}
                  value={form.category}
                  onChange={(value) => setFormValue(setForm, "category", value)}
                  required
                />
              </Field>
              <Field label="商品">
                <AutocompleteInput
                  options={items}
                  value={form.itemName}
                  onChange={(value) => setFormValue(setForm, "itemName", value)}
                  required
                />
              </Field>
              <Field label="规格">
                <input
                  value={form.sku}
                  onChange={(event) =>
                    setFormValue(setForm, "sku", event.target.value)
                  }
                />
              </Field>
              <Field label="单位">
                <input
                  value={form.unit}
                  onChange={(event) =>
                    setFormValue(setForm, "unit", event.target.value)
                  }
                  required
                />
              </Field>
              <Field label="数量">
                <input
                  type="number"
                  min="1"
                  value={form.quantity}
                  onChange={(event) =>
                    updateQuantity(Number(event.target.value))
                  }
                  required
                />
              </Field>
              <Field label="单价">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.unitPrice}
                  onChange={(event) =>
                    updatePriceField("unitPrice", event.target.value)
                  }
                  required
                />
              </Field>
              <Field label="金额">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.totalAmount}
                  onChange={(event) =>
                    updatePriceField("totalAmount", event.target.value)
                  }
                  required
                />
              </Field>
              <Field label="供应商">
                <AutocompleteInput
                  options={suppliers}
                  value={form.supplierName}
                  onChange={(value) =>
                    setFormValue(setForm, "supplierName", value)
                  }
                  required
                />
              </Field>
              <Field label="购买日期">
                <input
                  type="date"
                  value={form.purchasedAt}
                  onChange={(event) =>
                    setFormValue(setForm, "purchasedAt", event.target.value)
                  }
                />
              </Field>
              <div className="recyclingRequirementField">
                <label className="checkboxField">
                  <input
                    type="checkbox"
                    checked={form.requiresRecycling}
                    onChange={(event) =>
                      setFormValue(
                        setForm,
                        "requiresRecycling",
                        event.target.checked,
                      )
                    }
                  />
                  <span>需要回收</span>
                </label>
                <small>
                  现有商品必须与商品维护设置一致；新商品首次入库必须明确填写。
                </small>
              </div>
              <Field label="备注" className="fieldWide">
                <input
                  value={form.notes}
                  onChange={(event) =>
                    setFormValue(setForm, "notes", event.target.value)
                  }
                />
              </Field>
            </div>
            <div className="actions">
              <button type="submit" disabled={busy}>
                登记入库
              </button>
            </div>
          </form>
        ) : (
          <PurchaseImportView
            busy={busy}
            onDownloadTemplate={onDownloadTemplate}
            onPreview={onPreviewImport}
            onCommit={onCommitImportSheet}
          />
        )}
      </section>
      <RecentInboundPanel
        groups={recentInboundGroups}
        loading={recentInboundLoading}
        error={recentInboundError}
        onRefresh={onRefreshRecentInbounds}
        onEdit={openInboundEditor}
      />
      {selectedInbound && (
        <div
          className="rawMaterialDialogBackdrop"
          onMouseDown={() => setSelectedInbound(null)}
        >
          <section
            className="rawMaterialDialog purchaseInboundEditDialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="purchase-inbound-edit-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="rawMaterialDialogTitle">
              <div>
                <h2 id="purchase-inbound-edit-title">修改采购入库</h2>
                <p>
                  记录 #{selectedInbound.id} · 登记人{" "}
                  {selectedInbound.operatorName || "-"} · 登记时间{" "}
                  {selectedInbound.registeredAt}
                </p>
              </div>
              <button
                type="button"
                className="iconButton"
                onClick={() => setSelectedInbound(null)}
                aria-label="关闭采购入库修改"
              >
                <X size={18} />
              </button>
            </div>
            <form className="stack" onSubmit={submitEdit}>
              <div className="formGrid">
                <Field label="品种类别">
                  <AutocompleteInput
                    options={categories}
                    value={editForm.category}
                    onChange={(value) =>
                      setFormValue(setEditForm, "category", value)
                    }
                    required
                  />
                </Field>
                <Field label="商品">
                  <AutocompleteInput
                    options={items}
                    value={editForm.itemName}
                    onChange={(value) =>
                      setFormValue(setEditForm, "itemName", value)
                    }
                    onSelect={(option) => {
                      const item = items.find(
                        (candidate) => candidate.id === Number(option.id),
                      );
                      if (!item) return;
                      setEditForm((current) => ({
                        ...current,
                        category: item.category,
                        itemName: item.name,
                        sku: item.sku,
                        unit: item.unit,
                        requiresRecycling: item.requiresRecycling,
                      }));
                    }}
                    required
                  />
                </Field>
                <Field label="规格">
                  <input
                    value={editForm.sku}
                    onChange={(event) =>
                      setFormValue(setEditForm, "sku", event.target.value)
                    }
                  />
                </Field>
                <Field label="单位">
                  <input
                    value={editForm.unit}
                    onChange={(event) =>
                      setFormValue(setEditForm, "unit", event.target.value)
                    }
                    required
                  />
                </Field>
                <Field label="数量">
                  <input
                    type="number"
                    min="0.001"
                    step="0.001"
                    value={editForm.quantity}
                    onChange={(event) =>
                      updateEditQuantity(Number(event.target.value))
                    }
                    required
                  />
                </Field>
                <Field label="单价">
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={editForm.unitPrice}
                    onChange={(event) =>
                      updateEditPriceField("unitPrice", event.target.value)
                    }
                    required
                  />
                </Field>
                <Field label="金额">
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={editForm.totalAmount}
                    onChange={(event) =>
                      updateEditPriceField("totalAmount", event.target.value)
                    }
                    required
                  />
                </Field>
                <Field label="供应商">
                  <AutocompleteInput
                    options={suppliers}
                    value={editForm.supplierName}
                    onChange={(value) =>
                      setFormValue(setEditForm, "supplierName", value)
                    }
                    required
                  />
                </Field>
                <Field label="购买日期">
                  <input
                    type="date"
                    value={editForm.purchasedAt}
                    onChange={(event) =>
                      setFormValue(
                        setEditForm,
                        "purchasedAt",
                        event.target.value,
                      )
                    }
                    required
                  />
                </Field>
                <div className="recyclingRequirementField">
                  <label className="checkboxField">
                    <input
                      type="checkbox"
                      checked={editForm.requiresRecycling}
                      onChange={(event) =>
                        setFormValue(
                          setEditForm,
                          "requiresRecycling",
                          event.target.checked,
                        )
                      }
                    />
                    <span>需要回收</span>
                  </label>
                  <small>
                    已有商品沿用商品维护设置；填写全新商品资料时会自动建档。
                  </small>
                </div>
                <Field label="备注" className="fieldWide">
                  <input
                    value={editForm.notes}
                    onChange={(event) =>
                      setFormValue(setEditForm, "notes", event.target.value)
                    }
                  />
                </Field>
                <Field label="修改原因" className="fieldWide">
                  <textarea
                    value={editForm.changeReason}
                    onChange={(event) =>
                      setFormValue(
                        setEditForm,
                        "changeReason",
                        event.target.value,
                      )
                    }
                    maxLength={1000}
                    required
                  />
                </Field>
              </div>
              <div className="actions">
                <button type="submit" disabled={busy}>
                  保存修改
                </button>
              </div>
            </form>
            <div className="rawMaterialHistory">
              <h3>
                <History size={17} /> 修改历史
              </h3>
              {historyQuery.isLoading && <p>正在加载修改历史……</p>}
              {historyQuery.error && (
                <p className="formError">修改历史加载失败</p>
              )}
              {(historyQuery.data ?? []).map((audit) => (
                <article key={audit.id}>
                  <strong>
                    {audit.action === "create" ? "创建记录" : "修改记录"}
                  </strong>
                  <span>
                    {audit.changedByName || "-"} · {audit.changedAt}
                  </span>
                  <p>{purchaseInboundAuditSummary(audit)}</p>
                </article>
              ))}
            </div>
          </section>
        </div>
      )}
    </>
  );
}

function RecentInboundPanel({
  groups,
  loading,
  error,
  onRefresh,
  onEdit,
}: {
  groups: DepartmentRecentInboundGroup[];
  loading: boolean;
  error: string;
  onRefresh: () => Promise<unknown>;
  onEdit: (record: DepartmentRecentInboundRecord) => void;
}) {
  const records = useMemo(
    () =>
      groups
        .flatMap((group) => group.records)
        .sort(
          (left, right) =>
            right.registeredAt.localeCompare(left.registeredAt) ||
            right.id - left.id,
        ),
    [groups],
  );
  const recordPage = usePaginatedRows(records);

  return (
    <section className="panel">
      <PanelTitle title="库房近 7 天入库登记">
        <button
          type="button"
          className="secondaryButton"
          disabled={loading}
          onClick={() => void onRefresh()}
        >
          {loading ? "刷新中…" : "刷新"}
        </button>
      </PanelTitle>
      <div className="tableWrap">
        <table className="recentInboundTable" aria-label="库房近 7 天入库登记">
          <colgroup>
            <col className="recentInboundDateColumn" />
            <col className="recentInboundCategoryColumn" />
            <col className="recentInboundItemColumn" />
            <col className="recentInboundSkuColumn" />
            <col className="recentInboundQuantityColumn" />
            <col className="recentInboundUnitColumn" />
            <col className="recentInboundPriceColumn" />
            <col className="recentInboundAmountColumn" />
            <col className="recentInboundSupplierColumn" />
            <col className="recentInboundRecyclingColumn" />
            <col className="recentInboundOperatorColumn" />
            <col className="recentInboundNotesColumn" />
            <col className="recentInboundActionColumn" />
          </colgroup>
          <thead>
            <tr>
              <th>购买日期</th>
              <th>品种类别</th>
              <th>商品</th>
              <th>规格</th>
              <th>数量</th>
              <th>单位</th>
              <th>单价</th>
              <th>金额</th>
              <th>供应商</th>
              <th>是否回收</th>
              <th>登记人</th>
              <th>备注</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {error && (
              <tr>
                <td colSpan={13} className="emptyCell emptyCellCompact">
                  <span className="formError" role="alert">
                    {error}
                  </span>
                </td>
              </tr>
            )}
            {!error && loading && records.length === 0 && (
              <EmptyRow colSpan={13} message="正在加载近期入库记录…" compact />
            )}
            {recordPage.rows.map((record) => (
              <tr key={record.id}>
                <td className="nowrapCell">
                  {displayDate(record.purchasedAt)}
                </td>
                <td>{record.category || "-"}</td>
                <td>{record.itemName}</td>
                <td className="recentInboundSkuCell">{record.sku || "-"}</td>
                <td className="number">{recentInboundQuantity(record)}</td>
                <td>{record.unit}</td>
                <td className="number">{recentInboundUnitPrice(record)}</td>
                <td className="number">{recentInboundAmount(record)}</td>
                <td>{record.supplierName || "-"}</td>
                <td>{record.requiresRecycling ? "是" : "否"}</td>
                <td>{record.operatorName || "-"}</td>
                <td>{record.notes || "-"}</td>
                <td>
                  <div className="recentInboundAction">
                    <span
                      className={record.canEdit ? "badge ok" : "badge warn"}
                      title={record.editBlockedReason ?? "本笔入库尚未被使用"}
                    >
                      {record.canEdit
                        ? "可修改"
                        : record.usageStatus === "reserved"
                          ? "已占用"
                          : "已使用"}
                    </span>
                    <button
                      type="button"
                      className="secondaryButton"
                      disabled={!record.canEdit}
                      title={record.editBlockedReason ?? "修改本笔采购入库"}
                      aria-label={"修改 " + record.itemName}
                      onClick={() => onEdit(record)}
                    >
                      修改
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {!error && !loading && records.length === 0 && (
              <EmptyRow colSpan={13} message="近 7 天暂无入库登记" compact />
            )}
            <PlaceholderRows count={recordPage.placeholderCount} colSpan={13} />
          </tbody>
        </table>
      </div>
      <PaginationBar pagination={recordPage} />
    </section>
  );
}

function recentInboundQuantity(record: DepartmentRecentInboundRecord) {
  return formatQuantity(record.sourceQuantity ?? record.quantity);
}

function recentInboundUnitPrice(record: DepartmentRecentInboundRecord) {
  return recentInboundMoney(record.sourceUnitPrice ?? record.unitPrice);
}

function recentInboundAmount(record: DepartmentRecentInboundRecord) {
  return recentInboundMoney(record.sourceAmount ?? record.amount);
}

function recentInboundMoney(value: number | string | null) {
  return value === null ? "-" : `￥${formatTwoDecimals(value)}`;
}

type ManualInboundPriceSource = "unitPrice" | "totalAmount" | null;

function parseNonNegativeMoney(value: string) {
  if (value.trim() === "") return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

function formatCalculatedMoney(value: number) {
  return (Math.round((value + Number.EPSILON) * 100) / 100).toFixed(2);
}

function createManualInboundFormState() {
  return {
    category: "",
    itemName: "",
    sku: "",
    unit: "",
    quantity: 1,
    unitPrice: "",
    totalAmount: "",
    supplierName: "",
    purchasedAt: today(),
    requiresRecycling: false,
    notes: "",
  };
}

function createPurchaseInboundEditFormState(
  record?: DepartmentRecentInboundRecord,
) {
  return {
    category: record?.category ?? "",
    itemName: record?.itemName ?? "",
    sku: record?.sku ?? "",
    unit: record?.unit ?? "",
    quantity: Number(record?.sourceQuantity ?? record?.quantity ?? 1),
    unitPrice: String(record?.sourceUnitPrice ?? record?.unitPrice ?? ""),
    totalAmount: String(record?.sourceAmount ?? record?.amount ?? ""),
    supplierName: record?.supplierName ?? "",
    purchasedAt: record?.purchasedAt.slice(0, 10) ?? today(),
    requiresRecycling: record?.requiresRecycling ?? false,
    notes: record?.notes ?? "",
    changeReason: "",
  };
}

function updateInboundPriceValues<
  T extends { unitPrice: string; totalAmount: string; quantity: number },
>(
  current: T,
  source: Exclude<ManualInboundPriceSource, null>,
  value: string,
): T {
  if (value.trim() === "")
    return { ...current, unitPrice: "", totalAmount: "" };
  const enteredValue = parseNonNegativeMoney(value);
  if (source === "unitPrice") {
    return {
      ...current,
      unitPrice: value,
      totalAmount:
        enteredValue === null || current.quantity <= 0
          ? ""
          : formatCalculatedMoney(enteredValue * current.quantity),
    };
  }
  return {
    ...current,
    totalAmount: value,
    unitPrice:
      enteredValue === null || current.quantity <= 0
        ? ""
        : formatCalculatedMoney(enteredValue / current.quantity),
  };
}

function updateInboundQuantityValues<
  T extends { unitPrice: string; totalAmount: string; quantity: number },
>(current: T, source: ManualInboundPriceSource, quantity: number): T {
  if (source === "unitPrice") {
    const unitPrice = parseNonNegativeMoney(current.unitPrice);
    return {
      ...current,
      quantity,
      totalAmount:
        unitPrice === null || quantity <= 0
          ? ""
          : formatCalculatedMoney(unitPrice * quantity),
    };
  }
  if (source === "totalAmount") {
    const totalAmount = parseNonNegativeMoney(current.totalAmount);
    return {
      ...current,
      quantity,
      unitPrice:
        totalAmount === null || quantity <= 0
          ? ""
          : formatCalculatedMoney(totalAmount / quantity),
    };
  }
  return { ...current, quantity };
}

function purchaseInboundAuditSummary(audit: PurchaseInboundAudit) {
  if (!audit.before) return "首次创建采购入库记录。";
  const changes: string[] = [];
  const before = audit.before;
  const after = audit.after;
  if (before.purchasedAt.slice(0, 10) !== after.purchasedAt.slice(0, 10))
    changes.push(
      "购买日期：" +
        before.purchasedAt.slice(0, 10) +
        " → " +
        after.purchasedAt.slice(0, 10),
    );
  if (
    before.itemId !== after.itemId ||
    before.category !== after.category ||
    before.itemName !== after.itemName ||
    before.sku !== after.sku ||
    before.unit !== after.unit ||
    before.requiresRecycling !== after.requiresRecycling
  )
    changes.push(
      "商品：" +
        before.itemName +
        (before.sku ? " / " + before.sku : "") +
        " → " +
        after.itemName +
        (after.sku ? " / " + after.sku : ""),
    );
  if (before.quantity !== after.quantity)
    changes.push("数量：" + before.quantity + " → " + after.quantity);
  if (before.unitPrice !== after.unitPrice)
    changes.push(
      "单价：" + (before.unitPrice ?? "-") + " → " + (after.unitPrice ?? "-"),
    );
  if (before.amount !== after.amount)
    changes.push(
      "金额：" + (before.amount ?? "-") + " → " + (after.amount ?? "-"),
    );
  if (before.supplierName !== after.supplierName)
    changes.push(
      "供应商：" +
        (before.supplierName ?? "-") +
        " → " +
        (after.supplierName ?? "-"),
    );
  if (before.notes !== after.notes) changes.push("备注已修改");
  const summary = changes.length ? changes.join("；") : "业务字段未发生变化";
  return audit.changeReason
    ? summary + "；修改原因：" + audit.changeReason
    : summary;
}

type PendingOutboundConfirmation = {
  title: string;
  message: string;
  summaries?: string[];
  recyclingMessage?: string;
} & (
  | { kind: "single"; payload: OutboundInput }
  | { kind: "batch"; payload: BatchOutboundInput }
);

type OutboundViewProps = {
  inventory: InventoryRow[];
  departments: Department[];
  currentUser: CurrentUser;
  onSubmit: (payload: OutboundInput) => Promise<boolean>;
  onBatchSubmit: (payload: BatchOutboundInput) => Promise<boolean>;
  busy: boolean;
};

type OutboundPageProps = OutboundViewProps & {
  recentOutbounds: DepartmentRecentOutboundRecord[];
  recentOutboundsLoading: boolean;
  recentOutboundsError: string;
  onRefreshRecentOutbounds: () => Promise<unknown>;
};

export function OutboundPage({
  inventory,
  departments,
  currentUser,
  recentOutbounds,
  recentOutboundsLoading,
  recentOutboundsError,
  onRefreshRecentOutbounds,
  onSubmit,
  onBatchSubmit,
  busy,
}: OutboundPageProps) {
  const isWarehouseUser = Boolean(
    currentUser.role === "staff" &&
    currentUser.departmentId &&
    departments.some(
      (department) =>
        department.isWarehouse && department.id === currentUser.departmentId,
    ),
  );

  return (
    <>
      <OutboundView
        inventory={inventory}
        departments={departments}
        currentUser={currentUser}
        onSubmit={onSubmit}
        onBatchSubmit={onBatchSubmit}
        busy={busy}
      />
      {isWarehouseUser && (
        <RecentOutboundPanel
          records={recentOutbounds}
          loading={recentOutboundsLoading}
          error={recentOutboundsError}
          onRefresh={onRefreshRecentOutbounds}
        />
      )}
    </>
  );
}

export function OutboundView({
  inventory,
  departments,
  currentUser,
  onSubmit,
  onBatchSubmit,
  busy,
}: OutboundViewProps) {
  const [mode, setMode] = useState<"single" | "batch">("single");
  const [form, setForm] = useState(createOutboundFormState);
  const [batchForm, setBatchForm] = useState(createBatchOutboundFormState);
  const [batchSearch, setBatchSearch] = useState("");
  const [batchQuantities, setBatchQuantities] = useState<
    Record<number, number>
  >({});
  const [pendingConfirmation, setPendingConfirmation] =
    useState<PendingOutboundConfirmation | null>(null);
  const [confirming, setConfirming] = useState(false);

  const available = inventory.filter(
    (row) =>
      row.availableStock > 0 && row.departmentId === currentUser.departmentId,
  );
  const selectedItem = available.find((row) => row.id === Number(form.itemId));
  const targets = departments.filter(
    (department) => department.id !== currentUser.departmentId,
  );
  const normalizedBatchSearch = batchSearch.trim().toLocaleLowerCase();
  const filteredBatchItems = available.filter((row) =>
    [row.name, row.sku, row.category].some((value) =>
      value.toLocaleLowerCase().includes(normalizedBatchSearch),
    ),
  );
  const selectedBatchItems = available.filter(
    (row) => batchQuantities[row.id] !== undefined,
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const payload: OutboundInput = {
      itemId: Number(form.itemId),
      quantity: Number(form.quantity),
      mode: form.mode as OutboundInput["mode"],
      toDepartmentId: form.toDepartmentId
        ? Number(form.toDepartmentId)
        : undefined,
      usagePersonName: form.usagePersonName,
      outboundAt: form.outboundAt,
      notes: form.notes,
    };
    const item = selectedItem;
    const targetDepartment = targets.find(
      (department) => department.id === payload.toDepartmentId,
    );
    const targetLabel =
      form.mode === "transfer"
        ? `调拨给${targetDepartment?.name ?? "目标部门"}`
        : `直接使用，使用人：${form.usagePersonName}`;
    const confirmation = item
      ? buildOutboundConfirmation({
          itemName: item.name,
          unit: item.unit,
          quantity: payload.quantity,
          currentStock: item.stock,
          targetLabel,
        })
      : `确认登记出库：${form.itemSearch}，本次出库 ${payload.quantity}；${targetLabel}`;
    setPendingConfirmation({
      kind: "single",
      payload,
      title: "确认商品出库",
      message: confirmation,
      recyclingMessage:
        form.mode === "consume" && item?.requiresRecycling
          ? "提示：该商品需要回收"
          : undefined,
    });
  };

  const submitBatch = (event: FormEvent) => {
    event.preventDefault();
    if (!selectedBatchItems.length) return;

    const payload: BatchOutboundInput = {
      items: selectedBatchItems.map((item) => ({
        itemId: item.id,
        quantity: Number(batchQuantities[item.id]),
      })),
      mode: batchForm.mode as BatchOutboundInput["mode"],
      toDepartmentId:
        batchForm.mode === "transfer" && batchForm.toDepartmentId
          ? Number(batchForm.toDepartmentId)
          : undefined,
      usagePersonName:
        batchForm.mode === "consume" ? batchForm.usagePersonName : undefined,
      outboundAt: batchForm.outboundAt,
      notes: batchForm.notes,
    };
    const targetDepartment = targets.find(
      (department) => department.id === payload.toDepartmentId,
    );
    const targetLabel =
      batchForm.mode === "transfer"
        ? `调拨给${targetDepartment?.name ?? "目标部门"}`
        : `直接使用，使用人：${batchForm.usagePersonName}`;
    const recyclingCount = selectedBatchItems.filter(
      (item) => item.requiresRecycling,
    ).length;

    setPendingConfirmation({
      kind: "batch",
      payload,
      title: "确认批量出库",
      message: `本批次共 ${selectedBatchItems.length} 项商品；${targetLabel}`,
      summaries: selectedBatchItems.map((item) => {
        const quantity = Number(batchQuantities[item.id]);
        const skuLabel = item.sku ? ` / ${item.sku}` : "";
        return `${item.name}${skuLabel}：${formatQuantity(quantity)} / ${item.unit}；可用库存 ${formatQuantity(item.availableStock)} / ${item.unit}，出库后剩余 ${formatQuantity(normalizeQuantity(item.availableStock - quantity))} / ${item.unit}`;
      }),
      recyclingMessage:
        batchForm.mode === "consume" && recyclingCount > 0
          ? `提示：本批次包含 ${recyclingCount} 项需要回收的商品`
          : undefined,
    });
  };

  const toggleBatchItem = (itemId: number, checked: boolean) => {
    setBatchQuantities((current) => {
      if (checked) return { ...current, [itemId]: current[itemId] ?? 1 };
      const next = { ...current };
      delete next[itemId];
      return next;
    });
  };

  const confirmOutbound = async () => {
    if (!pendingConfirmation || confirming) return;
    setConfirming(true);
    try {
      const ok =
        pendingConfirmation.kind === "single"
          ? await onSubmit(pendingConfirmation.payload)
          : await onBatchSubmit(pendingConfirmation.payload);
      setPendingConfirmation(null);
      if (ok && pendingConfirmation.kind === "single") {
        setForm(createOutboundFormState());
      }
      if (ok && pendingConfirmation.kind === "batch") {
        setBatchForm(createBatchOutboundFormState());
        setBatchSearch("");
        setBatchQuantities({});
      }
    } finally {
      setConfirming(false);
    }
  };

  return (
    <section className="panel">
      <h2>商品出库 / 部门调拨</h2>
      <div
        className="outboundModeTabs"
        role="tablist"
        aria-label="商品出库方式"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === "single"}
          className={mode === "single" ? "active" : ""}
          onClick={() => setMode("single")}
        >
          单件出库
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "batch"}
          className={mode === "batch" ? "active" : ""}
          onClick={() => setMode("batch")}
        >
          批量出库
        </button>
      </div>
      {mode === "single" ? (
        <form className="stack" onSubmit={submit}>
          <div className="formGrid">
            <Field label="商品">
              <ItemSearchInput
                items={available}
                value={form.itemSearch}
                selectedId={form.itemId}
                onValueChange={(value) =>
                  setForm((current) => ({
                    ...current,
                    itemSearch: value,
                    itemId: "",
                  }))
                }
                onSelectItem={(item) =>
                  setForm((current) => ({
                    ...current,
                    itemSearch: item.name,
                    itemId: String(item.id),
                  }))
                }
              />
            </Field>
            <Field label="数量">
              <input
                type="number"
                min="0.001"
                step="0.001"
                max={selectedItem?.availableStock}
                value={form.quantity}
                onChange={(event) =>
                  setFormValue(setForm, "quantity", Number(event.target.value))
                }
                required
              />
            </Field>
            <Field label="方式">
              <select
                value={form.mode}
                onChange={(event) =>
                  setFormValue(setForm, "mode", event.target.value)
                }
              >
                <option value="consume">直接使用</option>
                <option value="transfer">调拨给部门</option>
              </select>
            </Field>
            {form.mode === "transfer" ? (
              <Field label="接收部门">
                <select
                  value={form.toDepartmentId}
                  onChange={(event) =>
                    setFormValue(setForm, "toDepartmentId", event.target.value)
                  }
                  required
                >
                  <option value="">请选择</option>
                  {targets.map((department) => (
                    <option key={department.id} value={department.id}>
                      {department.name}
                    </option>
                  ))}
                </select>
              </Field>
            ) : (
              <Field label="使用人">
                <input
                  value={form.usagePersonName}
                  onChange={(event) =>
                    setFormValue(setForm, "usagePersonName", event.target.value)
                  }
                  required
                />
              </Field>
            )}
            <Field label="出库日期">
              <input
                type="date"
                value={form.outboundAt}
                onChange={(event) =>
                  setFormValue(setForm, "outboundAt", event.target.value)
                }
              />
            </Field>
            <Field label="备注" className="fieldWide">
              <input
                value={form.notes}
                onChange={(event) =>
                  setFormValue(setForm, "notes", event.target.value)
                }
              />
            </Field>
          </div>
          <div className="actions">
            <button type="submit" disabled={busy}>
              登记出库
            </button>
          </div>
        </form>
      ) : (
        <form className="stack" onSubmit={submitBatch}>
          <div className="formGrid">
            <Field label="方式">
              <select
                value={batchForm.mode}
                onChange={(event) =>
                  setFormValue(setBatchForm, "mode", event.target.value)
                }
              >
                <option value="consume">直接使用</option>
                <option value="transfer">调拨给部门</option>
              </select>
            </Field>
            {batchForm.mode === "transfer" ? (
              <Field label="接收部门">
                <select
                  value={batchForm.toDepartmentId}
                  onChange={(event) =>
                    setFormValue(
                      setBatchForm,
                      "toDepartmentId",
                      event.target.value,
                    )
                  }
                  required
                >
                  <option value="">请选择</option>
                  {targets.map((department) => (
                    <option key={department.id} value={department.id}>
                      {department.name}
                    </option>
                  ))}
                </select>
              </Field>
            ) : (
              <Field label="使用人">
                <input
                  value={batchForm.usagePersonName}
                  onChange={(event) =>
                    setFormValue(
                      setBatchForm,
                      "usagePersonName",
                      event.target.value,
                    )
                  }
                  required
                />
              </Field>
            )}
            <Field label="出库日期">
              <input
                type="date"
                value={batchForm.outboundAt}
                onChange={(event) =>
                  setFormValue(setBatchForm, "outboundAt", event.target.value)
                }
              />
            </Field>
            <Field label="备注" className="fieldWide">
              <input
                value={batchForm.notes}
                onChange={(event) =>
                  setFormValue(setBatchForm, "notes", event.target.value)
                }
              />
            </Field>
            <Field label="搜索商品" className="fieldWide">
              <input
                type="search"
                value={batchSearch}
                placeholder="按商品名称、SKU 或分类搜索"
                onChange={(event) => setBatchSearch(event.target.value)}
              />
            </Field>
          </div>
          <div className="outboundBatchSelectionSummary" aria-live="polite">
            已选择 {selectedBatchItems.length} 项商品
          </div>
          <div className="tableWrap outboundBatchTableWrap">
            <table className="outboundBatchTable">
              <thead>
                <tr>
                  <th aria-label="选择商品" />
                  <th>商品</th>
                  <th>SKU</th>
                  <th>分类</th>
                  <th>单位</th>
                  <th>可用库存</th>
                  <th>出库数量</th>
                </tr>
              </thead>
              <tbody>
                {filteredBatchItems.map((item) => {
                  const selected = batchQuantities[item.id] !== undefined;
                  return (
                    <tr key={item.id} className={selected ? "selected" : ""}>
                      <td>
                        <input
                          className="tableCheckboxInput"
                          type="checkbox"
                          checked={selected}
                          aria-label={`选择商品：${item.name}`}
                          onChange={(event) =>
                            toggleBatchItem(item.id, event.target.checked)
                          }
                          disabled={busy}
                        />
                      </td>
                      <td>{item.name}</td>
                      <td>{item.sku || "-"}</td>
                      <td>{item.category}</td>
                      <td>{item.unit}</td>
                      <td className="number">{item.availableStock}</td>
                      <td>
                        <input
                          className="tableNumberInput"
                          type="number"
                          min="0.001"
                          step="0.001"
                          max={item.availableStock}
                          value={batchQuantities[item.id] ?? 1}
                          aria-label={`出库数量：${item.name}`}
                          onChange={(event) =>
                            setBatchQuantities((current) => ({
                              ...current,
                              [item.id]: Number(event.target.value),
                            }))
                          }
                          disabled={!selected || busy}
                          required={selected}
                        />
                      </td>
                    </tr>
                  );
                })}
                {!filteredBatchItems.length && (
                  <tr>
                    <td colSpan={7} className="emptyCell">
                      没有符合条件的可出库商品
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="actions">
            <button
              type="submit"
              disabled={busy || selectedBatchItems.length === 0}
            >
              登记批量出库（{selectedBatchItems.length}）
            </button>
          </div>
        </form>
      )}
      {pendingConfirmation && (
        <OutboundConfirmationDialog
          title={pendingConfirmation.title}
          message={pendingConfirmation.message}
          summaries={pendingConfirmation.summaries}
          recyclingMessage={pendingConfirmation.recyclingMessage}
          busy={busy || confirming}
          onCancel={() => setPendingConfirmation(null)}
          onConfirm={() => void confirmOutbound()}
        />
      )}
    </section>
  );
}

function RecentOutboundPanel({
  records,
  loading,
  error,
  onRefresh,
}: {
  records: DepartmentRecentOutboundRecord[];
  loading: boolean;
  error: string;
  onRefresh: () => Promise<unknown>;
}) {
  return (
    <MovementLedgerTable
      title="库房近 7 天出库登记"
      ariaLabel="库房近 7 天出库登记"
      movements={records}
      showCost={false}
      loading={loading}
      error={error}
      emptyMessage="近 7 天暂无出库登记"
      onRefresh={onRefresh}
    />
  );
}

function OutboundConfirmationDialog({
  title,
  message,
  summaries,
  recyclingMessage,
  busy,
  onCancel,
  onConfirm,
}: {
  title: string;
  message: string;
  summaries?: string[];
  recyclingMessage?: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div
      className="rawMaterialDialogBackdrop"
      onMouseDown={() => {
        if (!busy) onCancel();
      }}
    >
      <section
        className="rawMaterialDialog outboundConfirmationDialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="outbound-confirmation-title"
        aria-describedby={`outbound-confirmation-message${summaries?.length ? " outbound-confirmation-items" : ""} outbound-confirmation-impact`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="outbound-confirmation-title">{title}</h2>
        <p
          id="outbound-confirmation-message"
          className="outboundConfirmationMessage"
        >
          {message}
        </p>
        {summaries && summaries.length > 0 && (
          <ul
            id="outbound-confirmation-items"
            className="outboundConfirmationItems"
          >
            {summaries.map((summary) => (
              <li key={summary}>{summary}</li>
            ))}
          </ul>
        )}
        {recyclingMessage && (
          <strong className="outboundRecyclingReminder">
            {recyclingMessage}
          </strong>
        )}
        <p
          id="outbound-confirmation-impact"
          className="outboundConfirmationImpact"
        >
          确认后会立即写入库存记录。
        </p>
        <div className="actions outboundConfirmationActions">
          <button
            type="button"
            className="secondaryButton"
            onClick={onCancel}
            disabled={busy}
            autoFocus
          >
            取消
          </button>
          <button type="button" onClick={onConfirm} disabled={busy}>
            {busy ? "正在出库…" : "确认出库"}
          </button>
        </div>
      </section>
    </div>
  );
}

function createOutboundFormState() {
  return {
    itemId: "",
    itemSearch: "",
    quantity: 1,
    mode: "consume",
    toDepartmentId: "",
    usagePersonName: "",
    outboundAt: today(),
    notes: "",
  };
}

function createBatchOutboundFormState() {
  return {
    mode: "consume",
    toDepartmentId: "",
    usagePersonName: "",
    outboundAt: today(),
    notes: "",
  };
}

export function ProductOutboundView({
  inventory,
  productOutbounds,
  drafts,
  canCreate,
  canManageHistory,
  onSubmit,
  onUpdate,
  onConfirm,
  onCancel,
  busy,
}: {
  inventory: InventoryRow[];
  productOutbounds: ProductOutbound[];
  drafts: ProductOutboundDraft[];
  canCreate: boolean;
  canManageHistory: boolean;
  onSubmit: (payload: ProductOutboundDraftInput) => Promise<boolean>;
  onUpdate: (
    id: number,
    payload: ProductOutboundDraftInput,
  ) => Promise<boolean>;
  onConfirm: (id: number) => Promise<boolean>;
  onCancel: (id: number) => Promise<boolean>;
  busy: boolean;
}) {
  const [form, setForm] = useState({
    productName: "",
    projectName: "",
    finishedQuantity: 1,
    outboundAt: today(),
    notes: "",
  });
  const [components, setComponents] = useState([createProductComponentRow()]);
  const [editingDraftId, setEditingDraftId] = useState<number | null>(null);
  const preEditSnapshotRef = useRef<{
    form: typeof form;
    components: typeof components;
  } | null>(null);
  const available = inventory.filter((row) => row.availableStock > 0);

  const resetProductOutboundForm = useCallback(() => {
    preEditSnapshotRef.current = null;
    setEditingDraftId(null);
    setForm({
      productName: "",
      projectName: "",
      finishedQuantity: 1,
      outboundAt: today(),
      notes: "",
    });
    setComponents([createProductComponentRow()]);
  }, []);

  useEffect(() => {
    if (
      editingDraftId !== null &&
      !drafts.some((draft) => draft.id === editingDraftId)
    ) {
      resetProductOutboundForm();
    }
  }, [drafts, editingDraftId, resetProductOutboundForm]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const componentSummaries = components.map((component) => {
      const item = available.find((row) => row.id === Number(component.itemId));
      return `${item?.name ?? component.itemSearch} x${component.quantity}`;
    });
    if (
      !confirmRegistration(
        `确认保存待制作记录：${form.productName}，成品数量 ${form.finishedQuantity}，使用库存：${componentSummaries.join("；")}？`,
      )
    )
      return;
    const payload = {
      ...form,
      components: components.map((component) => ({
        itemId: Number(component.itemId),
        quantity: Number(component.quantity),
      })),
    };
    const ok = editingDraftId
      ? await onUpdate(editingDraftId, payload)
      : await onSubmit(payload);
    if (ok) {
      resetProductOutboundForm();
    }
  };

  const confirmDraft = async (draftId: number) => {
    const ok = await onConfirm(draftId);
    if (ok && editingDraftId === draftId) {
      resetProductOutboundForm();
    }
  };

  const editDraft = (draft: ProductOutboundDraft) => {
    if (editingDraftId !== null) return;
    preEditSnapshotRef.current = {
      form: { ...form },
      components: components.map((component) => ({ ...component })),
    };
    setEditingDraftId(draft.id);
    setForm({
      productName: draft.productName,
      projectName: draft.projectName,
      finishedQuantity: draft.finishedQuantity,
      outboundAt: draft.outboundAt.slice(0, 10),
      notes: draft.notes,
    });
    setComponents(
      draft.components.map((component) => ({
        itemId: String(component.itemId),
        itemSearch: component.itemName,
        quantity: component.quantity,
      })),
    );
  };

  const cancelDraftEdit = () => {
    const snapshot = preEditSnapshotRef.current;
    if (!snapshot) {
      resetProductOutboundForm();
      return;
    }
    preEditSnapshotRef.current = null;
    setEditingDraftId(null);
    setForm({ ...snapshot.form });
    setComponents(snapshot.components.map((component) => ({ ...component })));
  };

  return (
    <>
      {canCreate && (
        <section className="panel">
          <h2>成品制作登记</h2>
          <form
            className="stack"
            onSubmit={submit}
            data-testid="product-outbound-form"
          >
            <div className="formGrid">
              <Field label="成品名称">
                <input
                  data-testid="product-outbound-product-name"
                  value={form.productName}
                  onChange={(event) =>
                    setFormValue(setForm, "productName", event.target.value)
                  }
                  required
                />
              </Field>
              <Field label="使用项目">
                <input
                  data-testid="product-outbound-project-name"
                  value={form.projectName}
                  onChange={(event) =>
                    setFormValue(setForm, "projectName", event.target.value)
                  }
                  required
                />
              </Field>
              <Field label="成品数量">
                <input
                  data-testid="product-outbound-finished-quantity"
                  type="number"
                  min="1"
                  value={form.finishedQuantity}
                  onChange={(event) =>
                    setFormValue(
                      setForm,
                      "finishedQuantity",
                      Number(event.target.value),
                    )
                  }
                  required
                />
              </Field>
              <Field label="制作日期">
                <input
                  data-testid="product-outbound-date"
                  type="date"
                  value={form.outboundAt}
                  onChange={(event) =>
                    setFormValue(setForm, "outboundAt", event.target.value)
                  }
                />
              </Field>
              <Field label="备注" className="fieldWide">
                <input
                  data-testid="product-outbound-notes"
                  value={form.notes}
                  onChange={(event) =>
                    setFormValue(setForm, "notes", event.target.value)
                  }
                />
              </Field>
            </div>
            <div className="productComponents">
              <div className="componentHeader">
                <strong>使用库存</strong>
                <button
                  type="button"
                  className="secondaryButton componentAddButton"
                  onClick={() =>
                    setComponents((current) => [
                      ...current,
                      createProductComponentRow(),
                    ])
                  }
                >
                  +
                </button>
              </div>
              {components.map((component, index) => (
                <div className="componentRow" key={index}>
                  <Field label="商品" className="componentItemSearchField">
                    <ItemSearchInput
                      items={available}
                      value={component.itemSearch}
                      selectedId={component.itemId}
                      searchBySku
                      onValueChange={(value) =>
                        updateArrayRow(setComponents, index, {
                          itemSearch: value,
                          itemId: "",
                        })
                      }
                      onSelectItem={(item) =>
                        updateArrayRow(setComponents, index, {
                          itemSearch: item.name,
                          itemId: String(item.id),
                        })
                      }
                    />
                  </Field>
                  <Field label="数量">
                    <input
                      data-testid={`product-outbound-component-quantity-${index}`}
                      type="number"
                      min="0.001"
                      step="0.001"
                      value={component.quantity}
                      onChange={(event) =>
                        updateArrayRow(setComponents, index, {
                          quantity: Number(event.target.value),
                        })
                      }
                      required
                    />
                  </Field>
                  <button
                    type="button"
                    className="secondaryButton"
                    onClick={() =>
                      setComponents((current) =>
                        current.filter((_, rowIndex) => rowIndex !== index),
                      )
                    }
                    disabled={components.length <= 1}
                  >
                    删除
                  </button>
                </div>
              ))}
            </div>
            <div className="actions">
              <button
                type="submit"
                disabled={busy}
                data-testid="product-outbound-submit"
              >
                {editingDraftId === null ? "保存待制作" : "保存修改"}
              </button>
            </div>
          </form>
        </section>
      )}
      <section className="panel">
        <h2>待制作清单</h2>
        <div className="tableWrap">
          <table>
            <thead>
              <tr>
                <th>制作日期</th>
                <th>成品</th>
                <th>项目</th>
                <th>数量</th>
                <th>使用库存</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {drafts.map((draft) => (
                <tr key={draft.id}>
                  <td>{displayDate(draft.outboundAt)}</td>
                  <td>{draft.productName}</td>
                  <td>{draft.projectName || "-"}</td>
                  <td className="number">{draft.finishedQuantity}</td>
                  <td>
                    <div className="recordLineList">
                      {draft.components.map((component) => (
                        <div key={component.id}>
                          {component.itemName} x{component.quantity}
                        </div>
                      ))}
                    </div>
                  </td>
                  <td>
                    {canCreate && (
                      <div className="actions">
                        <button
                          type="button"
                          className="secondaryButton"
                          onClick={() =>
                            editingDraftId === draft.id
                              ? cancelDraftEdit()
                              : editDraft(draft)
                          }
                          disabled={
                            busy ||
                            (editingDraftId !== null &&
                              editingDraftId !== draft.id)
                          }
                          data-testid={`product-outbound-edit-${draft.id}`}
                        >
                          {editingDraftId === draft.id ? "取消修改" : "修改"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm("确认制作并扣减所用库存吗？"))
                              void confirmDraft(draft.id);
                          }}
                          disabled={busy}
                          data-testid={`product-outbound-confirm-${draft.id}`}
                        >
                          确认制作
                        </button>
                        <button
                          type="button"
                          className="secondaryButton"
                          onClick={() => {
                            if (window.confirm("确认取消该待制作记录吗？"))
                              void onCancel(draft.id);
                          }}
                          disabled={busy}
                        >
                          取消
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {!drafts.length && <EmptyRow colSpan={6} />}
            </tbody>
          </table>
        </div>
      </section>
      <ProductOutboundHistory
        rows={productOutbounds}
        canManage={canManageHistory}
      />
    </>
  );
}

function createProductComponentRow() {
  return { itemId: "", itemSearch: "", quantity: 1 };
}

export function RecyclingView({
  records,
  canRecover,
  canExport,
  onRecover,
  busy,
}: {
  records: RecyclingRecord[];
  canRecover: boolean;
  canExport: boolean;
  onRecover: (
    recordIds: number[],
    recoveredAt: string,
    quantity: number,
  ) => Promise<boolean>;
  busy: boolean;
}) {
  const pendingGroups = useMemo(
    () => groupPendingRecyclingRecords(records),
    [records],
  );
  const recoveredRows = useMemo(
    () => records.filter((record) => record.recoveredAt),
    [records],
  );
  const [pendingSearch, setPendingSearch] = useState("");
  const [historyFilters, setHistoryFilters] = useState<RecyclingHistoryFilters>(
    createEmptyRecyclingHistoryFilters,
  );
  const [drafts, setDrafts] = useState<Record<string, RecyclingRecoverDraft>>(
    {},
  );
  const historyFilterOptions = useMemo(
    () => ({
      categories: getTextFilterOptions(
        recoveredRows,
        (record) => record.category,
      ),
      outboundDates: getDateFilterOptions(
        recoveredRows,
        (record) => record.outboundAt,
      ),
      recoveredDates: getDateFilterOptions(
        recoveredRows,
        (record) => record.recoveredAt,
      ),
      operators: getTextFilterOptions(
        recoveredRows,
        (record) => record.recoveryOperatorName,
      ),
    }),
    [recoveredRows],
  );
  const filteredRecoveredRows = useMemo(
    () => applyRecyclingHistoryFilters(recoveredRows, historyFilters),
    [recoveredRows, historyFilters],
  );
  const filteredPendingGroups = useMemo(() => {
    const query = pendingSearch.trim().toLocaleLowerCase();
    if (!query) return pendingGroups;
    return pendingGroups.filter((group) =>
      group.usagePersonName.toLocaleLowerCase().includes(query),
    );
  }, [pendingGroups, pendingSearch]);
  const pendingPage = usePaginatedRows(filteredPendingGroups);
  const recoveredPage = usePaginatedRows(filteredRecoveredRows);
  const recyclingExportUrl = buildExportUrl(
    "/api/export/recycling-records.xlsx",
    [
      ...queryParams("category", historyFilters.categories),
      ...queryParams("outboundDate", historyFilters.outboundDates),
      ...queryParams("recoveredDate", historyFilters.recoveredDates),
      ...queryParams("operator", historyFilters.operators),
    ],
  );

  useEffect(() => {
    setHistoryFilters((current) => {
      const normalized = normalizeRecyclingHistoryFilters(
        current,
        historyFilterOptions,
      );
      return recyclingHistoryFiltersEqual(current, normalized)
        ? current
        : normalized;
    });
  }, [historyFilterOptions]);

  useEffect(() => {
    setDrafts((current) => {
      const next: Record<string, RecyclingRecoverDraft> = {};
      for (const group of pendingGroups) {
        const key = recyclingGroupDraftKey(group);
        const currentDraft = current[key];
        next[key] = {
          quantity: Math.min(
            Math.max(Number(currentDraft?.quantity ?? group.quantity), 1),
            group.quantity,
          ),
          recoveredAt: currentDraft?.recoveredAt || today(),
        };
      }
      return next;
    });
  }, [pendingGroups]);

  const updateDraft = (
    group: GroupedRecyclingRecord,
    patch: Partial<RecyclingRecoverDraft>,
  ) => {
    const key = recyclingGroupDraftKey(group);
    setDrafts((current) => ({
      ...current,
      [key]: {
        ...recyclingDefaultDraft(group),
        ...current[key],
        ...patch,
      },
    }));
  };

  const submitRecover = async (group: GroupedRecyclingRecord) => {
    const draft =
      drafts[recyclingGroupDraftKey(group)] ?? recyclingDefaultDraft(group);
    await onRecover(group.recordIds, draft.recoveredAt, Number(draft.quantity));
  };

  return (
    <>
      <section className="panel">
        <PanelTitle title="待回收列表">
          <input
            className="tableSearchInput"
            value={pendingSearch}
            onChange={(event) => setPendingSearch(event.target.value)}
            placeholder="搜索使用人"
            aria-label="搜索待回收使用人"
          />
        </PanelTitle>
        <div className="tableWrap">
          <table className="recyclingTable recyclingPendingTable">
            <colgroup>
              <col className="recyclingPersonColumn" />
              <col className="recyclingCategoryColumn" />
              <col className="recyclingItemColumn" />
              <col className="recyclingSkuColumn" />
              <col className="recyclingQuantityColumn" />
              <col className="recyclingPendingQuantityColumn" />
              <col className="recyclingDateColumn" />
              <col className="recyclingRecoveredDateColumn" />
              <col className="recyclingNotesColumn" />
              <col className="recyclingTailColumn" />
            </colgroup>
            <thead>
              <tr>
                <th>使用人</th>
                <th>品种类别</th>
                <th>商品</th>
                <th>规格</th>
                <th>单位</th>
                <th>待回收数量</th>
                <th>出库时间</th>
                <th>回收时间</th>
                <th>备注</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {pendingPage.rows.map((group) => {
                const draft =
                  drafts[recyclingGroupDraftKey(group)] ??
                  recyclingDefaultDraft(group);
                return (
                  <tr key={recyclingGroupDraftKey(group)}>
                    <td>{group.usagePersonName}</td>
                    <td>{group.category || "-"}</td>
                    <td>{group.itemName}</td>
                    <td>{group.sku || "-"}</td>
                    <td>{group.unit}</td>
                    <td className="number">{group.quantity}</td>
                    <td>{displayDate(group.outboundAt)}</td>
                    <td>
                      {canRecover ? (
                        <input
                          className="tableDateInput"
                          type="date"
                          value={draft.recoveredAt}
                          onChange={(event) =>
                            updateDraft(group, {
                              recoveredAt: event.target.value,
                            })
                          }
                          disabled={busy}
                          aria-label="回收日期"
                        />
                      ) : (
                        "-"
                      )}
                    </td>
                    <td>{group.outboundNotes || "-"}</td>
                    <td>
                      {canRecover ? (
                        <div className="recoverControl">
                          <input
                            type="number"
                            min="0.001"
                            step="0.001"
                            max={group.quantity}
                            value={draft.quantity}
                            onChange={(event) =>
                              updateDraft(group, {
                                quantity: Number(event.target.value),
                              })
                            }
                            disabled={busy}
                            aria-label="本次回收数量"
                          />
                          <button
                            type="button"
                            className="tableActionButton"
                            onClick={() => void submitRecover(group)}
                            disabled={
                              busy ||
                              draft.quantity <= 0 ||
                              draft.quantity > group.quantity ||
                              !draft.recoveredAt
                            }
                          >
                            回收
                          </button>
                        </div>
                      ) : (
                        "-"
                      )}
                    </td>
                  </tr>
                );
              })}
              {!filteredPendingGroups.length && (
                <EmptyRow colSpan={10} compact />
              )}
              <PlaceholderRows
                count={pendingPage.placeholderCount}
                colSpan={10}
              />
            </tbody>
          </table>
        </div>
        <PaginationBar pagination={pendingPage} />
      </section>

      {canExport && (
        <section className="panel">
          <PanelTitle title="回收流水" exportUrl={recyclingExportUrl} />
          <div className="tableWrap">
            <table className="recyclingTable recyclingHistoryTable">
              <colgroup>
                <col className="recyclingCategoryColumn" />
                <col className="recyclingItemColumn" />
                <col className="recyclingSkuColumn" />
                <col className="recyclingQuantityColumn" />
                <col className="recyclingQuantityColumn" />
                <col className="recyclingPersonColumn" />
                <col className="recyclingPersonColumn" />
                <col className="recyclingDateColumn" />
                <col className="recyclingRecoveredDateColumn" />
              </colgroup>
              <thead>
                <tr>
                  <FilterHeader
                    label="品种类别"
                    options={textFilterOptions(historyFilterOptions.categories)}
                    selectedValues={historyFilters.categories}
                    onChange={(categories) =>
                      setHistoryFilters((current) => ({
                        ...current,
                        categories,
                      }))
                    }
                  />
                  <th>商品</th>
                  <th>规格</th>
                  <th>单位</th>
                  <th>数量</th>
                  <th>使用人</th>
                  <FilterHeader
                    label="操作人"
                    options={textFilterOptions(historyFilterOptions.operators)}
                    selectedValues={historyFilters.operators}
                    onChange={(operators) =>
                      setHistoryFilters((current) => ({
                        ...current,
                        operators,
                      }))
                    }
                  />
                  <FilterHeader
                    label="出库时间"
                    options={dateFilterOptions(
                      historyFilterOptions.outboundDates,
                    )}
                    selectedValues={historyFilters.outboundDates}
                    onChange={(outboundDates) =>
                      setHistoryFilters((current) => ({
                        ...current,
                        outboundDates,
                      }))
                    }
                  />
                  <FilterHeader
                    label="回收时间"
                    options={dateFilterOptions(
                      historyFilterOptions.recoveredDates,
                    )}
                    selectedValues={historyFilters.recoveredDates}
                    onChange={(recoveredDates) =>
                      setHistoryFilters((current) => ({
                        ...current,
                        recoveredDates,
                      }))
                    }
                  />
                </tr>
              </thead>
              <tbody>
                {recoveredPage.rows.map((record) => (
                  <tr key={record.id}>
                    <td>{record.category || "-"}</td>
                    <td>{record.itemName}</td>
                    <td>{record.sku || "-"}</td>
                    <td>{record.unit}</td>
                    <td className="number">{record.quantity}</td>
                    <td>{record.usagePersonName}</td>
                    <td>{record.recoveryOperatorName || "-"}</td>
                    <td>{displayDate(record.outboundAt)}</td>
                    <td>{displayDate(record.recoveredAt)}</td>
                  </tr>
                ))}
                {!filteredRecoveredRows.length && (
                  <EmptyRow colSpan={9} compact />
                )}
                <PlaceholderRows
                  count={recoveredPage.placeholderCount}
                  colSpan={9}
                />
              </tbody>
            </table>
          </div>
          <PaginationBar pagination={recoveredPage} />
        </section>
      )}
    </>
  );
}

type RecyclingRecoverDraft = {
  quantity: number;
  recoveredAt: string;
};

function recyclingGroupDraftKey(group: GroupedRecyclingRecord) {
  return group.recordIds.join("-");
}

function recyclingDefaultDraft(
  group: GroupedRecyclingRecord,
): RecyclingRecoverDraft {
  return {
    quantity: group.quantity,
    recoveredAt: today(),
  };
}

function ItemSearchInput({
  items,
  value,
  selectedId,
  searchBySku = false,
  onValueChange,
  onSelectItem,
}: {
  items: InventoryRow[];
  value: string;
  selectedId: string;
  searchBySku?: boolean;
  onValueChange: (value: string) => void;
  onSelectItem: (item: InventoryRow) => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const selectedItem = items.find((item) => item.id === Number(selectedId));
  const displayValue = selectedItem ? itemSearchLabel(selectedItem) : value;
  const query = value.trim().toLocaleLowerCase();
  const matches = useMemo(() => {
    const rows = query
      ? items.filter(
          (item) =>
            item.name.toLocaleLowerCase().includes(query) ||
            (searchBySku && item.sku.toLocaleLowerCase().includes(query)),
        )
      : items;
    return rows.slice(0, 20);
  }, [items, query, searchBySku]);

  useEffect(() => {
    inputRef.current?.setCustomValidity(
      value.trim() && !selectedId ? "请从候选项选择商品" : "",
    );
  }, [selectedId, value]);

  useEffect(() => {
    setHighlightedIndex((current) =>
      current >= matches.length ? -1 : current,
    );
  }, [matches.length]);

  const selectItem = (item: InventoryRow) => {
    onSelectItem(item);
    setOpen(false);
    setHighlightedIndex(-1);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      if (matches.length)
        setHighlightedIndex((current) => (current + 1) % matches.length);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (matches.length)
        setHighlightedIndex((current) =>
          current <= 0 ? matches.length - 1 : current - 1,
        );
      return;
    }
    if (event.key === "Enter") {
      if (open && highlightedIndex >= 0 && matches[highlightedIndex]) {
        event.preventDefault();
        selectItem(matches[highlightedIndex]);
        return;
      }
      if (!selectedId && matches.length === 1) {
        event.preventDefault();
        selectItem(matches[0]);
        return;
      }
      if (!selectedId) event.preventDefault();
      setOpen(false);
      return;
    }
    if (event.key === "Escape") {
      setOpen(false);
      setHighlightedIndex(-1);
    }
  };

  return (
    <div className="itemSearch">
      <input
        ref={inputRef}
        value={displayValue}
        onChange={(event) => {
          onValueChange(event.target.value);
          setOpen(true);
          setHighlightedIndex(-1);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={handleKeyDown}
        placeholder={
          searchBySku ? "输入商品名称或型号规格搜索" : "输入商品名称搜索"
        }
        autoComplete="off"
        aria-expanded={open}
        aria-haspopup="listbox"
        required
      />
      {open && (
        <div className="itemSearchMenu" role="listbox">
          {matches.map((item, index) => (
            <button
              key={item.id}
              type="button"
              className={`itemSearchOption${index === highlightedIndex ? " active" : ""}`}
              onMouseDown={(event) => {
                event.preventDefault();
                selectItem(item);
              }}
              role="option"
              aria-selected={index === highlightedIndex}
            >
              {itemSearchLabel(item)}
            </button>
          ))}
          {!matches.length && <div className="itemSearchEmpty">无匹配商品</div>}
        </div>
      )}
    </div>
  );
}

function ProductOutboundHistory({
  rows,
  canManage,
}: {
  rows: ProductOutbound[];
  canManage: boolean;
}) {
  const [departmentFilters, setDepartmentFilters] = useState<string[]>([]);
  const [dateFilters, setDateFilters] = useState<string[]>([]);
  const departmentOptions = useMemo(() => {
    const departmentsById = new Map<string, string>();
    for (const row of rows)
      departmentsById.set(
        String(row.sourceDepartmentId),
        row.sourceDepartmentName,
      );
    return Array.from(departmentsById.entries())
      .map(([value, label]) => ({ value, label }))
      .sort((left, right) => left.label.localeCompare(right.label, "zh-CN"));
  }, [rows]);
  const dateOptions = useMemo(
    () => getDateFilterOptions(rows, (row) => row.outboundAt),
    [rows],
  );

  useEffect(() => {
    setDepartmentFilters((current) => {
      const availableValues = departmentOptions.map((option) => option.value);
      const normalized = keepAvailableSelectedValues(current, availableValues);
      return stringArraysEqual(current, normalized) ? current : normalized;
    });
  }, [departmentOptions]);

  useEffect(() => {
    setDateFilters((current) => {
      const normalized = keepAvailableSelectedValues(current, dateOptions);
      return stringArraysEqual(current, normalized) ? current : normalized;
    });
  }, [dateOptions]);

  const filteredRows = useMemo(() => {
    if (!canManage) return rows;
    const departmentSet = new Set(departmentFilters);
    const dateSet = new Set(dateFilters);
    return rows.filter((row) => {
      if (
        departmentSet.size > 0 &&
        !departmentSet.has(String(row.sourceDepartmentId))
      )
        return false;
      if (!dateMatchesFilter(row.outboundAt, dateSet)) return false;
      return true;
    });
  }, [canManage, rows, departmentFilters, dateFilters]);
  const page = usePaginatedRows(filteredRows);
  const exportUrl = buildExportUrl("/api/export/product-outbounds.xlsx", [
    ...queryParams("departmentId", departmentFilters),
    ...queryParams("date", dateFilters),
  ]);

  return (
    <section className="panel">
      <PanelTitle
        title="成品制作记录"
        exportUrl={canManage ? exportUrl : undefined}
      />
      <div className="tableWrap">
        <table className="productOutboundTable">
          <colgroup>
            <col className="productOutboundDateColumn" />
            <col className="productOutboundProductColumn" />
            <col className="productOutboundProjectColumn" />
            <col className="productOutboundDepartmentColumn" />
            <col className="productOutboundQuantityColumn" />
            <col className="productOutboundComponentsColumn" />
            {canManage && <col className="productOutboundCostColumn" />}
            <col className="productOutboundNotesColumn" />
          </colgroup>
          <thead>
            <tr>
              {canManage ? (
                <FilterHeader
                  label="制作日期"
                  options={dateFilterOptions(dateOptions)}
                  selectedValues={dateFilters}
                  onChange={setDateFilters}
                />
              ) : (
                <th>制作日期</th>
              )}
              <th>成品</th>
              <th>项目</th>
              {canManage ? (
                <FilterHeader
                  label="制作部门"
                  options={departmentOptions}
                  selectedValues={departmentFilters}
                  onChange={setDepartmentFilters}
                />
              ) : (
                <th>制作部门</th>
              )}
              <th>数量</th>
              <th>使用库存</th>
              {canManage && <th>成本</th>}
              <th>备注</th>
            </tr>
          </thead>
          <tbody>
            {page.rows.map((row) => (
              <tr key={row.id}>
                <td>{displayDate(row.outboundAt)}</td>
                <td>{row.productName}</td>
                <td>{row.projectName || "-"}</td>
                <td>{row.sourceDepartmentName}</td>
                <td className="number">{row.finishedQuantity}</td>
                <td>
                  <div className="recordLineList">
                    {row.components.map((component) => (
                      <div key={component.id}>
                        {productOutboundComponentSummary(component)}
                      </div>
                    ))}
                  </div>
                </td>
                {canManage && (
                  <td className="number">
                    {formatAmount(row.costAmount ?? null)}
                  </td>
                )}
                <td>{row.notes || "-"}</td>
              </tr>
            ))}
            {!filteredRows.length && (
              <EmptyRow colSpan={canManage ? 8 : 7} compact />
            )}
            <PlaceholderRows
              count={page.placeholderCount}
              colSpan={canManage ? 8 : 7}
            />
          </tbody>
        </table>
      </div>
      <PaginationBar pagination={page} />
    </section>
  );
}

function ItemsView({
  items,
  inventory,
  onSaveChanges,
  onDelete,
  busy,
}: {
  items: Item[];
  inventory: InventoryRow[];
  onSaveChanges: (payloads: ItemInput[]) => Promise<boolean>;
  onDelete: (id: number) => Promise<boolean>;
  busy: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [drafts, setDrafts] = useState<Record<number, ItemEditDraft>>({});
  const [filters, setFilters] = useState<InventoryFilters>(
    createEmptyInventoryFilters,
  );
  const [search, setSearch] = useState("");
  const stockByItemId = useMemo(
    () => new Map(inventory.map((row) => [row.id, row.stock])),
    [inventory],
  );
  const categoryOptions = useMemo(
    () => getInventoryCategoryFilterOptions(items),
    [items],
  );
  const categoryFilterOptions = useMemo(
    () =>
      categoryOptions.map((category) => ({ value: category, label: category })),
    [categoryOptions],
  );

  useEffect(() => {
    setFilters((current) => {
      const normalized = normalizeInventoryFilters(current, categoryOptions);
      return inventoryFiltersEqual(current, normalized) ? current : normalized;
    });
  }, [categoryOptions]);

  const filteredItems = useMemo(
    () =>
      applyItemMasterSearch(
        applyCategoryRecyclingFilters(items, filters),
        search,
      ),
    [items, filters, search],
  );
  const itemPage = usePaginatedRows(filteredItems);

  const startEditing = () => {
    setDrafts(createItemEditDrafts(items));
    setEditing(true);
  };

  const cancelEditing = () => {
    setDrafts({});
    setEditing(false);
  };

  const updateDraft = (itemId: number, patch: Partial<ItemEditDraft>) => {
    setDrafts((current) => ({
      ...current,
      [itemId]: { ...current[itemId], ...patch },
    }));
  };

  const saveChanges = async () => {
    const payloads: ItemInput[] = [];
    for (const item of items) {
      const draft = drafts[item.id] ?? createItemEditDraft(item);
      if (
        draft.minStock === item.minStock &&
        draft.requiresRecycling === item.requiresRecycling
      )
        continue;
      payloads.push({
        id: item.id,
        category: item.category,
        name: item.name,
        sku: item.sku,
        unit: item.unit,
        minStock: draft.minStock,
        requiresRecycling: draft.requiresRecycling,
        notes: item.notes,
      });
    }

    if (!payloads.length) {
      cancelEditing();
      return;
    }

    const ok = await onSaveChanges(payloads);
    if (ok) cancelEditing();
  };

  const deleteItem = async (item: Item) => {
    const stock = stockByItemId.get(item.id) ?? 0;
    if (stock > 0 || item.minStock > 0) return;
    if (!window.confirm(`确认删除商品“${item.name}”？`)) return;
    const ok = await onDelete(item.id);
    if (ok) cancelEditing();
  };

  return (
    <section className="panel">
      <PanelTitle title="商品主数据">
        <input
          className="tableSearchInput"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="搜索商品/规格"
          aria-label="搜索商品主数据"
        />
        <div className="itemTableToolbar">
          {editing ? (
            <>
              <button
                type="button"
                className="secondaryButton"
                onClick={cancelEditing}
                disabled={busy}
              >
                取消编辑
              </button>
              <button
                type="button"
                onClick={() => void saveChanges()}
                disabled={busy}
              >
                保存
              </button>
            </>
          ) : (
            <button
              type="button"
              className="secondaryButton"
              onClick={startEditing}
              disabled={busy}
            >
              编辑
            </button>
          )}
        </div>
      </PanelTitle>
      <div className="tableWrap">
        <table className="itemMaintenanceTable">
          <colgroup>
            <col className="itemCategoryColumn" />
            <col className="itemNameColumn" />
            <col className="itemSkuColumn" />
            <col className="itemUnitColumn" />
            <col className="itemStockColumn" />
            <col className="itemMinStockColumn" />
            <col className="itemRecyclingColumn" />
            {editing && <col className="itemActionColumn" />}
          </colgroup>
          <thead>
            <tr>
              <FilterHeader
                label="类别"
                options={categoryFilterOptions}
                selectedValues={filters.categories}
                onChange={(categories) =>
                  setFilters((current) => ({ ...current, categories }))
                }
              />
              <th>商品</th>
              <th>规格</th>
              <th>单位</th>
              <th>当前库存</th>
              <th>最低库存</th>
              <FilterHeader
                label="回收"
                options={inventoryRecyclingOptions}
                selectedValues={filters.recycling}
                onChange={(recycling) =>
                  setFilters((current) => ({ ...current, recycling }))
                }
              />
              {editing && <th>操作</th>}
            </tr>
          </thead>
          <tbody>
            {itemPage.rows.map((item) => {
              const draft = drafts[item.id] ?? createItemEditDraft(item);
              const stock = stockByItemId.get(item.id) ?? 0;
              return (
                <tr key={item.id}>
                  <td>{item.category}</td>
                  <td>{item.name}</td>
                  <td>{item.sku || "-"}</td>
                  <td>{item.unit}</td>
                  <td className="number">{stock}</td>
                  <td className="number">
                    {editing ? (
                      <input
                        className="tableNumberInput"
                        type="number"
                        min="0"
                        value={draft.minStock}
                        onChange={(event) =>
                          updateDraft(item.id, {
                            minStock: Math.max(0, Number(event.target.value)),
                          })
                        }
                      />
                    ) : (
                      item.minStock
                    )}
                  </td>
                  <td>
                    {editing ? (
                      <input
                        className="tableCheckboxInput"
                        type="checkbox"
                        checked={draft.requiresRecycling}
                        onChange={(event) =>
                          updateDraft(item.id, {
                            requiresRecycling: event.target.checked,
                          })
                        }
                        aria-label="需要回收"
                      />
                    ) : item.requiresRecycling ? (
                      "需要"
                    ) : (
                      "无需"
                    )}
                  </td>
                  {editing && (
                    <td>
                      <button
                        type="button"
                        className="tableActionButton dangerButton"
                        onClick={() => void deleteItem(item)}
                        disabled={busy || stock > 0 || item.minStock > 0}
                        title={itemDeleteTitle(item, stock)}
                      >
                        删除
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
            {!filteredItems.length && (
              <EmptyRow colSpan={editing ? 8 : 7} compact />
            )}
            <PlaceholderRows
              count={itemPage.placeholderCount}
              colSpan={editing ? 8 : 7}
            />
          </tbody>
        </table>
      </div>
      <PaginationBar pagination={itemPage} />
    </section>
  );
}

function UserManagementView({
  users,
  departments,
  onCreate,
  onUpdate,
  onResetPassword,
  onDelete,
  busy,
}: {
  users: ManagedUser[];
  departments: Department[];
  onCreate: (payload: UserInput) => Promise<boolean>;
  onUpdate: (id: number, payload: UserUpdateInput) => Promise<boolean>;
  onResetPassword: (id: number, password: string) => Promise<boolean>;
  onDelete: (id: number) => Promise<boolean>;
  busy: boolean;
}) {
  const [form, setForm] = useState(createUserFormState);
  const [drafts, setDrafts] = useState<Record<number, UserEditDraft>>({});
  const [resetPasswords, setResetPasswords] = useState<Record<number, string>>(
    {},
  );

  useEffect(() => {
    setDrafts(createUserEditDrafts(users));
  }, [users]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const ok = await onCreate({
      ...form,
      departmentId: Number(form.departmentId),
    });
    if (ok) setForm(createUserFormState());
  };

  const updateDraft = (userId: number, patch: Partial<UserEditDraft>) => {
    setDrafts((current) => ({
      ...current,
      [userId]: { ...current[userId], ...patch },
    }));
  };

  const saveUser = async (user: ManagedUser) => {
    const draft = drafts[user.id] ?? createUserEditDraft(user);
    if (!draft.departmentId) return;
    await onUpdate(user.id, {
      displayName: draft.displayName,
      departmentId: Number(draft.departmentId),
      active: draft.active,
    });
  };

  const resetPassword = async (user: ManagedUser) => {
    const password = resetPasswords[user.id] ?? "";
    const ok = await onResetPassword(user.id, password);
    if (ok) setResetPasswords((current) => ({ ...current, [user.id]: "" }));
  };

  const deleteUser = async (user: ManagedUser) => {
    if (
      !window.confirm(
        `确认删除员工账号“${user.displayName}（${user.username}）”？`,
      )
    )
      return;
    await onDelete(user.id);
  };

  return (
    <>
      <section className="panel">
        <h2>新增员工账号</h2>
        <form className="stack" onSubmit={submit}>
          <div className="formGrid">
            <Field label="用户名">
              <input
                value={form.username}
                onChange={(event) =>
                  setFormValue(setForm, "username", event.target.value)
                }
                pattern="[A-Za-z0-9._-]{2,64}"
                title="2-64 位字母、数字、点、下划线或短横线"
                required
              />
            </Field>
            <Field label="员工姓名">
              <input
                value={form.displayName}
                onChange={(event) =>
                  setFormValue(setForm, "displayName", event.target.value)
                }
                required
              />
            </Field>
            <Field label="所属部门">
              <select
                value={form.departmentId}
                onChange={(event) =>
                  setFormValue(setForm, "departmentId", event.target.value)
                }
                required
              >
                <option value="">请选择</option>
                {departments.map((department) => (
                  <option key={department.id} value={department.id}>
                    {department.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="初始密码">
              <PasswordInput
                minLength={6}
                maxLength={64}
                value={form.password}
                onChange={(event) =>
                  setFormValue(setForm, "password", event.target.value)
                }
                required
              />
            </Field>
          </div>
          <div className="actions">
            <button type="submit" disabled={busy}>
              创建账号
            </button>
          </div>
        </form>
      </section>

      <section className="panel">
        <h2>员工账号列表</h2>
        <div className="tableWrap">
          <table className="userManagementTable">
            <colgroup>
              <col className="userUsernameColumn" />
              <col className="userDisplayNameColumn" />
              <col className="userDepartmentColumn" />
              <col className="userStatusColumn" />
              <col className="userTypeColumn" />
              <col className="userPasswordColumn" />
              <col className="userActionColumn" />
            </colgroup>
            <thead>
              <tr>
                <th>用户名</th>
                <th>姓名</th>
                <th>部门</th>
                <th>状态</th>
                <th>类型</th>
                <th>重置密码</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => {
                const editable = !user.isSystem;
                const draft = drafts[user.id] ?? createUserEditDraft(user);
                return (
                  <tr key={user.id}>
                    <td>
                      <strong>{user.username}</strong>
                      <span className="mutedBlock">
                        {accountRoleLabel(user)}
                      </span>
                    </td>
                    <td>
                      <input
                        className="tableTextInput"
                        value={draft.displayName}
                        onChange={(event) =>
                          updateDraft(user.id, {
                            displayName: event.target.value,
                          })
                        }
                        disabled={!editable || busy}
                      />
                    </td>
                    <td>
                      <select
                        className="tableSelect"
                        value={draft.departmentId}
                        onChange={(event) =>
                          updateDraft(user.id, {
                            departmentId: event.target.value,
                          })
                        }
                        disabled={!editable || busy}
                      >
                        <option value="">未绑定</option>
                        {departments.map((department) => (
                          <option key={department.id} value={department.id}>
                            {department.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <label className="tableCheckboxField">
                        <input
                          className="tableCheckboxInput"
                          type="checkbox"
                          checked={draft.active}
                          onChange={(event) =>
                            updateDraft(user.id, {
                              active: event.target.checked,
                            })
                          }
                          disabled={!editable || busy}
                        />
                        <span
                          className={`badge ${draft.active ? "ok" : "warn"}`}
                        >
                          {draft.active ? "启用" : "停用"}
                        </span>
                      </label>
                    </td>
                    <td>
                      <span
                        className={`badge ${user.isSystem ? "warn" : "ok"}`}
                      >
                        {user.isSystem ? "系统内置" : "自建员工"}
                      </span>
                    </td>
                    <td>
                      <div className="inlinePasswordForm">
                        <input
                          type="password"
                          minLength={6}
                          maxLength={64}
                          placeholder="新密码"
                          value={resetPasswords[user.id] ?? ""}
                          onChange={(event) =>
                            setResetPasswords((current) => ({
                              ...current,
                              [user.id]: event.target.value,
                            }))
                          }
                          disabled={!editable || busy}
                        />
                        <button
                          type="button"
                          className="tableActionButton secondaryButton"
                          onClick={() => void resetPassword(user)}
                          disabled={
                            !editable ||
                            busy ||
                            !(resetPasswords[user.id] ?? "")
                          }
                        >
                          重置
                        </button>
                      </div>
                    </td>
                    <td>
                      <div className="tableActionGroup">
                        <button
                          type="button"
                          className="tableActionButton"
                          onClick={() => void saveUser(user)}
                          disabled={!editable || busy || !draft.departmentId}
                        >
                          保存
                        </button>
                        <button
                          type="button"
                          className="tableActionButton dangerButton"
                          onClick={() => void deleteUser(user)}
                          disabled={!editable || busy}
                        >
                          删除
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!users.length && <EmptyRow colSpan={7} />}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

type UserEditDraft = {
  displayName: string;
  departmentId: string;
  active: boolean;
};

function createUserFormState() {
  return {
    username: "",
    displayName: "",
    departmentId: "",
    password: "",
  };
}

function createUserEditDraft(user: ManagedUser): UserEditDraft {
  return {
    displayName: user.displayName,
    departmentId: user.departmentId === null ? "" : String(user.departmentId),
    active: user.active,
  };
}

function createUserEditDrafts(users: ManagedUser[]) {
  return Object.fromEntries(
    users.map((user) => [user.id, createUserEditDraft(user)]),
  );
}

function accountRoleLabel(user: CurrentUser | ManagedUser) {
  if (user.role === "boss") return "老板";
  return user.departmentName ? `员工 / ${user.departmentName}` : "员工";
}

type ItemEditDraft = {
  minStock: number;
  requiresRecycling: boolean;
};

function createItemEditDraft(item: Item): ItemEditDraft {
  return {
    minStock: item.minStock,
    requiresRecycling: item.requiresRecycling,
  };
}

function createItemEditDrafts(items: Item[]) {
  return Object.fromEntries(
    items.map((item) => [item.id, createItemEditDraft(item)]),
  );
}

export function SupplierManagementView({
  purchases,
  rawMaterials,
}: {
  purchases: SupplierPurchase[];
  rawMaterials: RawMaterialReceipt[];
}) {
  const [filters, setFilters] = useState<SupplierManagementFilters>(
    createEmptySupplierManagementFilters,
  );
  const yearOptions = useMemo(
    () => supplierPurchaseYearOptions(purchases, rawMaterials),
    [purchases, rawMaterials],
  );
  const monthOptions = useMemo(
    () => supplierPurchaseMonthOptions(purchases, rawMaterials, filters.years),
    [filters.years, purchases, rawMaterials],
  );
  const purchaseSupplierOptions = useMemo(
    () =>
      supplierPurchaseSupplierOptions(purchases, filters.years, filters.months),
    [filters.months, filters.years, purchases],
  );
  const rawMaterialSupplierOptions = useMemo(
    () =>
      supplierRawMaterialSupplierOptions(
        rawMaterials,
        filters.years,
        filters.months,
      ),
    [filters.months, filters.years, rawMaterials],
  );
  const purchaseSupplierFilterOptions = useMemo(
    () => [{ value: "", label: "全部供应商" }, ...purchaseSupplierOptions],
    [purchaseSupplierOptions],
  );
  const rawMaterialSupplierFilterOptions = useMemo(
    () => [{ value: "", label: "全部供应商" }, ...rawMaterialSupplierOptions],
    [rawMaterialSupplierOptions],
  );
  const purchaseFilters = useMemo(
    () => ({
      years: filters.years,
      months: filters.months,
      supplier: filters.purchaseSupplier,
    }),
    [filters.months, filters.purchaseSupplier, filters.years],
  );
  const rawMaterialFilters = useMemo(
    () => ({
      years: filters.years,
      months: filters.months,
      supplier: filters.rawMaterialSupplier,
    }),
    [filters.months, filters.rawMaterialSupplier, filters.years],
  );
  const filteredPurchases = useMemo(
    () => applySupplierPurchaseFilters(purchases, purchaseFilters),
    [purchases, purchaseFilters],
  );
  const filteredRawMaterials = useMemo(
    () => applySupplierRawMaterialFilters(rawMaterials, rawMaterialFilters),
    [rawMaterials, rawMaterialFilters],
  );
  const purchaseAmount = filteredPurchases.reduce(
    (sum, purchase) => sum + (purchase.amount ?? 0),
    0,
  );
  const rawMaterialAmount = filteredRawMaterials.reduce(
    (sum, receipt) =>
      sum +
      receipt.groups.reduce(
        (groupSum, group) => groupSum + (group.amount ?? 0),
        0,
      ),
    0,
  );
  const selectedPurchaseSupplierName = supplierNameFromKey(
    filters.purchaseSupplier,
  );
  const selectedRawMaterialSupplierName = supplierNameFromKey(
    filters.rawMaterialSupplier,
  );
  const selectedPurchaseSupplierLabel =
    purchaseSupplierFilterOptions.find(
      (option) => option.value === filters.purchaseSupplier,
    )?.label ?? "全部供应商";
  const selectedRawMaterialSupplierLabel =
    rawMaterialSupplierFilterOptions.find(
      (option) => option.value === filters.rawMaterialSupplier,
    )?.label ?? "全部供应商";
  const supplierCount = new Set(
    [...purchaseSupplierOptions, ...rawMaterialSupplierOptions]
      .filter((option) => option.value !== missingSupplierKey)
      .map((option) => option.value),
  ).size;
  const hasSupplierRecords =
    purchaseSupplierOptions.length > 0 || rawMaterialSupplierOptions.length > 0;
  const purchaseExportUrl = filteredPurchases.length
    ? buildExportUrl("/api/export/supplier-purchases.xlsx", [
        ...queryParams("year", filters.years),
        ...queryParams("month", filters.months),
        ...(filters.purchaseSupplier === missingSupplierKey
          ? ([["includeMissing", "1"]] as ExportQueryParam[])
          : queryParams(
              "supplier",
              selectedPurchaseSupplierName
                ? [selectedPurchaseSupplierName]
                : [],
            )),
      ])
    : undefined;
  const rawMaterialExportUrl = filteredRawMaterials.length
    ? buildExportUrl("/api/export/supplier-raw-materials.xlsx", [
        ...queryParams("year", filters.years),
        ...queryParams("month", filters.months),
        ...queryParams(
          "supplier",
          selectedRawMaterialSupplierName
            ? [selectedRawMaterialSupplierName]
            : [],
        ),
      ])
    : undefined;

  useEffect(() => {
    setFilters((current) => {
      const normalized = normalizeSupplierManagementFilters(
        current,
        purchases,
        rawMaterials,
      );
      return supplierManagementFiltersEqual(current, normalized)
        ? current
        : normalized;
    });
  }, [filters.months, filters.years, purchases, rawMaterials]);

  return (
    <>
      <section className="panel supplierPurchaseControls">
        <PanelTitle title="供应商采购与原材料统计">
          <div className="supplierPurchaseFilters">
            <FilterControl
              label="年份"
              options={dateFilterOptions(yearOptions)}
              selectedValues={filters.years}
              onChange={(years) =>
                setFilters((current) => ({ ...current, years }))
              }
            />
            <FilterControl
              label="月份"
              options={monthFilterOptions(monthOptions)}
              selectedValues={filters.months}
              onChange={(months) =>
                setFilters((current) => ({ ...current, months }))
              }
            />
            <SingleFilterControl
              label="原材料供应商"
              groupName="supplier-management-raw-material-filter"
              options={rawMaterialSupplierFilterOptions}
              selectedValue={filters.rawMaterialSupplier}
              searchable
              onChange={(rawMaterialSupplier) =>
                setFilters((current) => ({ ...current, rawMaterialSupplier }))
              }
            />
            <SingleFilterControl
              label="辅料供应商"
              groupName="supplier-management-purchase-filter"
              options={purchaseSupplierFilterOptions}
              selectedValue={filters.purchaseSupplier}
              searchable
              onChange={(purchaseSupplier) =>
                setFilters((current) => ({ ...current, purchaseSupplier }))
              }
            />
          </div>
        </PanelTitle>
        <p className="supplierPurchaseScope">
          统计范围：库房采购入库与原材料清单
        </p>
        {hasSupplierRecords && (
          <div
            className="supplierManagementSupplierTitles"
            aria-label="当前筛选供应商"
          >
            <span>
              原材料：
              <strong>
                {selectedRawMaterialSupplierLabel || "暂无供应商"}
              </strong>
            </span>
            <span>
              辅料：
              <strong>{selectedPurchaseSupplierLabel || "暂无供应商"}</strong>
            </span>
          </div>
        )}
      </section>

      {!hasSupplierRecords ? (
        <section className="panel">
          <div className="emptyBlock">暂无供应商记录</div>
        </section>
      ) : (
        <>
          <section className="summaryGrid" aria-label="供应商采购与原材料摘要">
            <Summary label="供应商总数" value={supplierCount} />
            <Summary
              label="当前筛选记录"
              value={
                filteredPurchases.length +
                filteredRawMaterials.reduce(
                  (sum, receipt) => sum + receipt.groups.length,
                  0,
                )
              }
            />
            <Summary
              label="原材料采购金额"
              value={formatAmount(rawMaterialAmount)}
            />
            <Summary
              label="辅料采购金额"
              value={formatAmount(purchaseAmount)}
            />
          </section>
          <SupplierRawMaterialSection
            rows={filteredRawMaterials}
            exportUrl={rawMaterialExportUrl}
          />
          <SupplierPurchaseSection
            rows={filteredPurchases}
            exportUrl={purchaseExportUrl}
            showSupplierColumn={!filters.purchaseSupplier}
          />
        </>
      )}
    </>
  );
}

function SupplierPurchaseSection({
  rows,
  exportUrl,
  showSupplierColumn,
}: {
  rows: SupplierPurchase[];
  exportUrl?: string;
  showSupplierColumn: boolean;
}) {
  const purchasePage = usePaginatedRows(rows);
  const columnCount = showSupplierColumn ? 9 : 8;
  const totalAmount = rows.reduce(
    (sum, purchase) => sum + (purchase.amount ?? 0),
    0,
  );
  const missingAmountCount = rows.filter(
    (purchase) => purchase.amount === null,
  ).length;
  return (
    <section className="panel supplierPurchaseGroup">
      <PanelTitle
        title="辅料采购"
        exportUrl={exportUrl}
        exportLabel="导出辅料采购"
      >
        <div className="supplierPurchaseGroupTotals">
          <span>采购记录 {rows.length} 条</span>
          <span>已知金额 {formatAmount(totalAmount)}</span>
          {missingAmountCount > 0 && (
            <strong>金额缺失 {missingAmountCount} 条</strong>
          )}
        </div>
      </PanelTitle>
      <div className="tableWrap">
        <table
          className={`supplierPurchasesTable ${showSupplierColumn ? "withSupplierColumn" : ""}`}
        >
          <colgroup>
            <col className="supplierPurchaseDateColumn" />
            {showSupplierColumn && (
              <col className="supplierPurchaseSupplierColumn" />
            )}
            <col className="supplierPurchaseNameColumn" />
            <col className="supplierPurchaseSkuColumn" />
            <col className="supplierPurchaseUnitColumn" />
            <col className="supplierPurchaseQuantityColumn" />
            <col className="supplierPurchasePriceColumn" />
            <col className="supplierPurchaseAmountColumn" />
            <col className="supplierPurchaseNotesColumn" />
          </colgroup>
          <thead>
            <tr>
              <th>日期</th>
              {showSupplierColumn && <th>供应商</th>}
              <th>名称</th>
              <th>型号</th>
              <th>单位</th>
              <th>数量</th>
              <th>单价</th>
              <th>金额</th>
              <th>备注</th>
            </tr>
          </thead>
          <tbody>
            {purchasePage.rows.map((purchase) => (
              <tr key={purchase.id}>
                <td>{displayDate(purchase.purchasedAt)}</td>
                {showSupplierColumn && <td>{supplierLabel(purchase)}</td>}
                <td>{purchase.itemName}</td>
                <td>{purchase.sku || "-"}</td>
                <td>{purchase.unit || "-"}</td>
                <td className="number">
                  {formatTwoDecimals(purchase.quantity)}
                </td>
                <td className="number">{formatAmount(purchase.unitPrice)}</td>
                <td className="number">{formatAmount(purchase.amount)}</td>
                <td>{purchase.notes || "-"}</td>
              </tr>
            ))}
            {!rows.length && (
              <EmptyRow colSpan={columnCount} message="暂无辅料采购记录" />
            )}
            {rows.length > 0 && (
              <PlaceholderRows
                count={purchasePage.placeholderCount}
                colSpan={columnCount}
              />
            )}
          </tbody>
        </table>
      </div>
      {rows.length > 0 && <PaginationBar pagination={purchasePage} />}
    </section>
  );
}

function SupplierRawMaterialSection({
  rows,
  exportUrl,
}: {
  rows: RawMaterialReceipt[];
  exportUrl?: string;
}) {
  const groupRows = useMemo(
    () =>
      rows.flatMap((receipt) =>
        receipt.groups.map((group) => ({ receipt, group })),
      ),
    [rows],
  );
  const rawMaterialPage = usePaginatedRows(groupRows);
  const totalAmount = groupRows.reduce(
    (sum, row) => sum + (row.group.amount ?? 0),
    0,
  );
  const totalWeighbridgeWeight = groupRows.reduce(
    (sum, row) => sum + row.group.weighbridgeWeight,
    0,
  );
  const totalWeighbridgeWeightScale = maxRawMaterialWeightScale(
    groupRows.map((row) => row.group.weighbridgeWeightScale),
  );
  const unpricedGroupCount = groupRows.filter(
    (row) => row.group.unitPrice === null,
  ).length;
  return (
    <section className="panel supplierPurchaseGroup">
      <PanelTitle title="原材料" exportUrl={exportUrl} exportLabel="导出原材料">
        <div className="supplierPurchaseGroupTotals">
          <span>计重组 {groupRows.length} 个</span>
          <span>已知金额 {formatAmount(totalAmount)}</span>
          {unpricedGroupCount > 0 && (
            <strong>未填价格 {unpricedGroupCount} 组</strong>
          )}
          <span>
            过磅重量{" "}
            {formatWeight(totalWeighbridgeWeight, totalWeighbridgeWeightScale)}
          </span>
        </div>
      </PanelTitle>
      <div className="tableWrap">
        <table className="rawMaterialTable supplierRawMaterialTable">
          <thead>
            <tr>
              <th>日期</th>
              <th>车牌号</th>
              <th>名称</th>
              <th>型号规格</th>
              <th>单位</th>
              <th>数量</th>
              <th>开单重量</th>
              <th>单价</th>
              <th>金额</th>
              <th>过磅重量</th>
              <th>下差</th>
              <th>供货单位</th>
            </tr>
          </thead>
          <tbody>
            {rawMaterialPage.rows.map(({ receipt, group }) => (
              <tr key={group.id}>
                <td>{displayDate(receipt.receiptDate)}</td>
                <td>{receipt.vehicleNumber || "未填写"}</td>
                <td>{group.name}</td>
                <td>
                  {group.lines.map((line) => line.specification).join("；")}
                </td>
                <td>{group.lines.map((line) => line.unit).join("；")}</td>
                <td className="number">
                  {group.lines.map((line) => line.quantity).join("；")}
                </td>
                <td className="number">
                  {formatWeight(
                    group.documentWeight,
                    group.documentWeightScale,
                  )}
                </td>
                <td className="number">
                  {group.unitPrice === null
                    ? "未填写"
                    : formatAmount(group.unitPrice)}
                </td>
                <td className="number">
                  {group.amount === null
                    ? "未计算"
                    : formatAmount(group.amount)}
                </td>
                <td className="number">
                  {formatWeight(
                    group.weighbridgeWeight,
                    group.weighbridgeWeightScale,
                  )}
                </td>
                <td className="number">
                  {formatWeight(
                    group.weightDifference,
                    group.weightDifferenceScale,
                  )}
                </td>
                <td>{group.supplierName}</td>
              </tr>
            ))}
            {!groupRows.length && (
              <EmptyRow colSpan={12} message="暂无原材料记录" />
            )}
            {groupRows.length > 0 && (
              <PlaceholderRows
                count={rawMaterialPage.placeholderCount}
                colSpan={12}
              />
            )}
          </tbody>
        </table>
      </div>
      {groupRows.length > 0 && <PaginationBar pagination={rawMaterialPage} />}
    </section>
  );
}

type MovementTableRow = Pick<
  Movement,
  | "id"
  | "createdAt"
  | "departmentName"
  | "category"
  | "itemName"
  | "sku"
  | "unit"
  | "movementType"
  | "flowType"
  | "quantityDelta"
  | "reason"
  | "notes"
  | "operatorName"
> &
  Partial<
    Pick<Movement, "rowKey" | "sourceQuantity" | "amount" | "costStatus">
  >;

export function MovementsView({ movements }: { movements: Movement[] }) {
  return (
    <MovementLedgerTable
      title="库存流水"
      ariaLabel="库存流水"
      movements={movements}
      showCost
      exportBaseUrl="/api/export/movements.xlsx"
    />
  );
}

function MovementLedgerTable({
  title,
  ariaLabel,
  movements,
  showCost,
  exportBaseUrl,
  loading = false,
  error = "",
  emptyMessage = "暂无流水记录",
  onRefresh,
}: {
  title: string;
  ariaLabel: string;
  movements: MovementTableRow[];
  showCost: boolean;
  exportBaseUrl?: string;
  loading?: boolean;
  error?: string;
  emptyMessage?: string;
  onRefresh?: () => Promise<unknown>;
}) {
  const [filters, setFilters] = useState<MovementFilters>(
    createEmptyMovementFilters,
  );
  const filterOptions = useMemo(
    () => ({
      dates: getDateFilterOptions(movements, (movement) => movement.createdAt),
      departments: getTextFilterOptions(
        movements,
        (movement) => movement.departmentName,
      ),
      categories: getTextFilterOptions(
        movements,
        (movement) => movement.category,
      ),
      types: getMovementTypeFilterOptions(movements),
      flows: getTextFilterOptions(movements, (movement) =>
        movementFlowLabel(movement.flowType),
      ),
    }),
    [movements],
  );
  const filteredMovements = useMemo(
    () => applyMovementFilters(movements, filters),
    [movements, filters],
  );
  const movementPage = usePaginatedRows(filteredMovements);
  const exportUrl = exportBaseUrl
    ? buildExportUrl(exportBaseUrl, [
        ...queryParams("date", filters.dates),
        ...queryParams("department", filters.departments),
        ...queryParams("category", filters.categories),
        ...queryParams("type", filters.types),
        ...queryParams("flow", filters.flows),
      ])
    : undefined;
  const columnCount = showCost ? 10 : 9;

  useEffect(() => {
    setFilters((current) => {
      const normalized = normalizeMovementFilters(current, filterOptions);
      return movementFiltersEqual(current, normalized) ? current : normalized;
    });
  }, [filterOptions]);

  return (
    <section className="panel">
      <PanelTitle title={title} exportUrl={exportUrl}>
        {onRefresh && (
          <button
            type="button"
            className="secondaryButton"
            disabled={loading}
            onClick={() => void onRefresh()}
          >
            {loading ? "刷新中…" : "刷新"}
          </button>
        )}
      </PanelTitle>
      <div className="tableWrap">
        <table
          className={`movementsTable${showCost ? "" : " movementsTableWithoutCost"}`}
          aria-label={ariaLabel}
        >
          <colgroup>
            <col className="movementDateColumn" />
            <col className="movementDepartmentColumn" />
            <col className="movementCategoryColumn" />
            <col className="movementItemColumn" />
            <col className="movementTypeColumn" />
            <col className="movementFlowColumn" />
            <col className="movementQuantityColumn" />
            {showCost && <col className="movementAmountColumn" />}
            <col className="movementOperatorColumn" />
            <col className="movementNotesColumn" />
          </colgroup>
          <thead>
            <tr>
              <FilterHeader
                label="日期"
                options={dateFilterOptions(filterOptions.dates)}
                selectedValues={filters.dates}
                onChange={(dates) =>
                  setFilters((current) => ({ ...current, dates }))
                }
              />
              <FilterHeader
                label="部门"
                options={textFilterOptions(filterOptions.departments)}
                selectedValues={filters.departments}
                onChange={(departments) =>
                  setFilters((current) => ({ ...current, departments }))
                }
              />
              <FilterHeader
                label="品种类别"
                options={textFilterOptions(filterOptions.categories)}
                selectedValues={filters.categories}
                onChange={(categories) =>
                  setFilters((current) => ({ ...current, categories }))
                }
              />
              <th>商品</th>
              <FilterHeader
                label="类型"
                options={filterOptions.types.map((type) => ({
                  value: type,
                  label: movementTypeLabel(type),
                }))}
                selectedValues={filters.types}
                onChange={(types) =>
                  setFilters((current) => ({ ...current, types }))
                }
              />
              <FilterHeader
                label="业务"
                options={textFilterOptions(filterOptions.flows)}
                selectedValues={filters.flows}
                onChange={(flows) =>
                  setFilters((current) => ({ ...current, flows }))
                }
              />
              <th>数量</th>
              {showCost && <th>成本流转</th>}
              <th>操作人</th>
              <th>备注列/使用人</th>
            </tr>
          </thead>
          <tbody>
            {error && (
              <tr>
                <td
                  colSpan={columnCount}
                  className="emptyCell emptyCellCompact"
                >
                  <span className="formError" role="alert">
                    {error}
                  </span>
                </td>
              </tr>
            )}
            {!error && loading && movements.length === 0 && (
              <EmptyRow
                colSpan={columnCount}
                message="正在加载近期出库记录…"
                compact
              />
            )}
            {movementPage.rows.map((movement) => (
              <tr key={movement.rowKey ?? `stock:${movement.id}`}>
                <td>{displayDate(movement.createdAt)}</td>
                <td>{movement.departmentName}</td>
                <td>{movement.category || "-"}</td>
                <td>{movementItemLabel(movement)}</td>
                <td>
                  {movement.movementType === "inbound"
                    ? "入库"
                    : movement.movementType === "outbound"
                      ? "出库"
                      : "调整"}
                </td>
                <td>{movementFlowLabel(movement.flowType)}</td>
                <td
                  className={
                    movement.quantityDelta > 0
                      ? "positive number"
                      : "negative number"
                  }
                >
                  {formatSignedQuantity(
                    movement.quantityDelta,
                    movement.sourceQuantity,
                  )}
                </td>
                {showCost && (
                  <td
                    className={
                      movement.amount !== null &&
                      movement.amount !== undefined &&
                      movement.amount > 0
                        ? "positive number"
                        : movement.amount !== null &&
                            movement.amount !== undefined &&
                            movement.amount < 0
                          ? "negative number"
                          : "number"
                    }
                  >
                    {movementCostLabel(
                      movement.amount ?? null,
                      movement.costStatus ?? "missing",
                    )}
                  </td>
                )}
                <td>{movement.operatorName || "-"}</td>
                <td>{movementNotesLabel(movement)}</td>
              </tr>
            ))}
            {!error && !loading && !filteredMovements.length && (
              <EmptyRow
                colSpan={columnCount}
                message={movements.length ? "没有符合条件的记录" : emptyMessage}
                compact
              />
            )}
            <PlaceholderRows
              count={movementPage.placeholderCount}
              colSpan={columnCount}
            />
          </tbody>
        </table>
      </div>
      <PaginationBar pagination={movementPage} />
    </section>
  );
}

type FilterOption<T extends string> = {
  value: T;
  label: string;
};

type PaginationState<T> = {
  rows: readonly T[];
  page: number;
  pageSize: number;
  pageCount: number;
  totalRows: number;
  from: number;
  to: number;
  placeholderCount: number;
  canPrevious: boolean;
  canNext: boolean;
  previous: () => void;
  next: () => void;
  goTo: (page: number) => void;
};

function usePaginatedRows<T>(
  rows: readonly T[],
  pageSize = tablePageSize,
): PaginationState<T> {
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const normalizedPage = Math.min(page, pageCount);
  const start = (normalizedPage - 1) * pageSize;
  const pageRows = useMemo(
    () => rows.slice(start, start + pageSize),
    [rows, start, pageSize],
  );

  useEffect(() => {
    setPage(1);
  }, [rows, pageSize]);

  useEffect(() => {
    if (page !== normalizedPage) setPage(normalizedPage);
  }, [page, normalizedPage]);

  return {
    rows: pageRows,
    page: normalizedPage,
    pageSize,
    pageCount,
    totalRows: rows.length,
    from: rows.length ? start + 1 : 0,
    to: rows.length ? Math.min(start + pageRows.length, rows.length) : 0,
    placeholderCount: rows.length
      ? Math.max(0, pageSize - pageRows.length)
      : Math.max(0, pageSize - 1),
    canPrevious: normalizedPage > 1,
    canNext: normalizedPage < pageCount,
    previous: () => setPage((current) => Math.max(1, current - 1)),
    next: () => setPage((current) => Math.min(pageCount, current + 1)),
    goTo: (targetPage) => {
      if (!Number.isFinite(targetPage)) return;
      setPage(Math.min(pageCount, Math.max(1, Math.trunc(targetPage))));
    },
  };
}

function PaginationBar<T>({ pagination }: { pagination: PaginationState<T> }) {
  const [pageInput, setPageInput] = useState(String(pagination.page));

  useEffect(() => {
    setPageInput(String(pagination.page));
  }, [pagination.page]);

  const commitPageInput = () => {
    const requestedPage = Number(pageInput);
    if (!Number.isInteger(requestedPage)) {
      setPageInput(String(pagination.page));
      return;
    }
    const targetPage = Math.min(
      pagination.pageCount,
      Math.max(1, requestedPage),
    );
    pagination.goTo(targetPage);
    setPageInput(String(targetPage));
  };

  return (
    <div className="paginationBar">
      <span>
        共 {pagination.totalRows} 条，每页 {pagination.pageSize} 行，当前{" "}
        {pagination.from}-{pagination.to} 条
      </span>
      <div className="paginationButtons">
        <button
          type="button"
          className="secondaryButton"
          onClick={pagination.previous}
          disabled={!pagination.canPrevious}
        >
          上一页
        </button>
        <label>
          第
          <input
            className="paginationPageInput"
            type="number"
            min="1"
            max={pagination.pageCount}
            step="1"
            value={pageInput}
            onChange={(event) => setPageInput(event.target.value)}
            onBlur={commitPageInput}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              commitPageInput();
            }}
            aria-label="输入页码跳转"
          />
          / {pagination.pageCount} 页
        </label>
        <button
          type="button"
          className="secondaryButton"
          onClick={pagination.next}
          disabled={!pagination.canNext}
        >
          下一页
        </button>
      </div>
    </div>
  );
}

function PlaceholderRows({
  count,
  colSpan,
}: {
  count: number;
  colSpan: number;
}) {
  return (
    <>
      {Array.from({ length: count }, (_, index) => (
        <tr className="inventoryPlaceholderRow" key={`placeholder-${index}`}>
          <td colSpan={colSpan}>-</td>
        </tr>
      ))}
    </>
  );
}

function FilterHeader<T extends string>({
  label,
  options,
  selectedValues,
  onChange,
}: {
  label: string;
  options: Array<FilterOption<T>>;
  selectedValues: T[];
  onChange: (values: T[]) => void;
}) {
  return (
    <th className="inventoryFilterHeaderCell">
      <FilterControl
        label={label}
        options={options}
        selectedValues={selectedValues}
        onChange={onChange}
      />
    </th>
  );
}

function FilterControl<T extends string>({
  label,
  options,
  selectedValues,
  onChange,
}: {
  label: string;
  options: Array<FilterOption<T>>;
  selectedValues: T[];
  onChange: (values: T[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const selectedSet = useMemo(() => new Set(selectedValues), [selectedValues]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open]);

  const toggleValue = (value: T) => {
    if (selectedSet.has(value)) {
      onChange(
        selectedValues.filter((selectedValue) => selectedValue !== value),
      );
      return;
    }
    onChange([...selectedValues, value]);
  };

  return (
    <div className="inventoryFilter" ref={ref}>
      <button
        type="button"
        className={`inventoryFilterButton ${selectedValues.length ? "active" : ""}`}
        onClick={() => setOpen((current) => !current)}
      >
        <span>{label}</span>
        {selectedValues.length > 0 && <strong>{selectedValues.length}</strong>}
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="inventoryFilterMenu">
          <div className="inventoryFilterOptions">
            {options.map((option) => (
              <label className="inventoryFilterOption" key={option.value}>
                <input
                  type="checkbox"
                  checked={selectedSet.has(option.value)}
                  onChange={() => toggleValue(option.value)}
                />
                <span>{option.label}</span>
              </label>
            ))}
            {!options.length && (
              <div className="inventoryFilterEmpty">暂无可筛选项</div>
            )}
          </div>
          {selectedValues.length > 0 && (
            <div className="inventoryFilterFooter">
              <button
                type="button"
                className="inventoryFilterClear"
                onClick={() => onChange([])}
              >
                清空
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function SingleFilterControl<T extends string>({
  label,
  groupName,
  options,
  selectedValue,
  searchable = false,
  onChange,
}: {
  label: string;
  groupName: string;
  options: Array<FilterOption<T>>;
  selectedValue: T;
  searchable?: boolean;
  onChange: (value: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const ref = useRef<HTMLDivElement | null>(null);
  const selectedOption = options.find(
    (option) => option.value === selectedValue,
  );
  const normalizedSearchQuery = searchQuery.trim().toLocaleLowerCase();
  const optionMatchesSearch = (option: FilterOption<T>) =>
    option.label.toLocaleLowerCase().includes(normalizedSearchQuery);
  const filteredOptions =
    searchable && normalizedSearchQuery
      ? options.filter(
          (option) => option.value === "" || optionMatchesSearch(option),
        )
      : options;
  const hasSearchMatch =
    !normalizedSearchQuery || options.some(optionMatchesSearch);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) {
        setOpen(false);
        setSearchQuery("");
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open]);

  const toggleMenu = () => {
    if (open) setSearchQuery("");
    setOpen((current) => !current);
  };

  return (
    <div className="inventoryFilter" ref={ref}>
      <button
        type="button"
        className={`inventoryFilterButton ${selectedValue ? "active" : ""}`}
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={toggleMenu}
      >
        <span>{label}</span>
        {selectedOption && (
          <span className="supplierFilterCurrent">{selectedOption.label}</span>
        )}
        <ChevronDown size={14} />
      </button>
      {open && (
        <div
          className="inventoryFilterMenu"
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            setOpen(false);
            setSearchQuery("");
          }}
        >
          {searchable && (
            <div className="supplierFilterSearch">
              <input
                type="search"
                aria-label={`搜索${label}`}
                placeholder="搜索供应商"
                value={searchQuery}
                autoFocus
                onChange={(event) => setSearchQuery(event.target.value)}
              />
            </div>
          )}
          <div className="inventoryFilterOptions">
            {filteredOptions.map((option) => (
              <label className="inventoryFilterOption" key={option.value}>
                <input
                  type="radio"
                  name={groupName}
                  checked={selectedValue === option.value}
                  onChange={() => {
                    onChange(option.value);
                    setOpen(false);
                    setSearchQuery("");
                  }}
                />
                <span>{option.label}</span>
              </label>
            ))}
            {!hasSearchMatch && (
              <div className="inventoryFilterEmpty">未找到匹配供应商</div>
            )}
            {!searchable && !options.length && (
              <div className="inventoryFilterEmpty">暂无可筛选项</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function PanelTitle({
  title,
  exportUrl,
  exportLabel = "导出",
  children,
}: {
  title: string;
  exportUrl?: string;
  exportLabel?: string;
  children?: React.ReactNode;
}) {
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");

  const handleExport = async () => {
    if (!exportUrl || exporting) return;
    setExporting(true);
    setExportError("");
    try {
      await api.downloadExport(exportUrl);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "导出失败");
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <div className="panelTitle">
        <h2>{title}</h2>
        <div className="panelTitleActions">
          {children}
          {exportUrl && (
            <button
              type="button"
              className="secondaryButton"
              onClick={() => void handleExport()}
              disabled={exporting}
              title={`${exportLabel} XLSX`}
            >
              <Download size={16} />
              {exporting ? "导出中" : exportLabel}
            </button>
          )}
        </div>
      </div>
      {exportError && (
        <Notice
          tone="error"
          message={exportError}
          onClose={() => setExportError("")}
        />
      )}
    </>
  );
}

function EmptyRow({
  colSpan,
  message = "暂无数据",
  compact = false,
}: {
  colSpan: number;
  message?: string;
  compact?: boolean;
}) {
  return (
    <tr>
      <td
        colSpan={colSpan}
        className={`emptyCell${compact ? " emptyCellCompact" : ""}`}
      >
        {message}
      </td>
    </tr>
  );
}

function setFormValue<T extends Record<string, unknown>, K extends keyof T>(
  setForm: React.Dispatch<React.SetStateAction<T>>,
  key: K,
  value: T[K],
) {
  setForm((current) => ({ ...current, [key]: value }));
}

function updateArrayRow<T>(
  setRows: React.Dispatch<React.SetStateAction<T[]>>,
  index: number,
  patch: Partial<T>,
) {
  setRows((current) =>
    current.map((row, rowIndex) =>
      rowIndex === index ? { ...row, ...patch } : row,
    ),
  );
}

function activateRow(
  event: KeyboardEvent<HTMLTableRowElement>,
  action: () => void,
) {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  action();
}

function itemDeleteTitle(item: Item, stock: number) {
  if (stock > 0) return "当前商品还有库存，无法删除";
  if (item.minStock > 0) return "最低库存不为 0，无法删除";
  return "删除商品";
}

function roleLabel(user: CurrentUser) {
  if (user.role === "boss") return "老板";
  return user.departmentName ? `员工 / ${user.departmentName}` : "员工";
}

function movementItemLabel(
  movement: Pick<Movement, "itemName" | "sku" | "unit">,
) {
  return `${movement.itemName}${movement.sku ? ` / ${movement.sku}` : ""}${movement.unit ? ` / ${movement.unit}` : ""}`;
}

function inventoryMovementContextLabel(movement: InventoryFlowMovement) {
  return (
    [
      movement.supplierName ? `供应商：${movement.supplierName}` : "",
      movement.relatedDepartmentName
        ? `关联部门：${movement.relatedDepartmentName}`
        : "",
      movement.externalOrderNo ? `单号：${movement.externalOrderNo}` : "",
    ]
      .filter(Boolean)
      .join(" / ") || "-"
  );
}

function itemSearchLabel(item: InventoryRow) {
  return `${item.name}${item.sku ? ` / ${item.sku}` : ""}${item.unit ? ` / ${item.unit}` : ""}，库存 ${item.stock}`;
}

function productOutboundComponentSummary(component: {
  itemName: string;
  sku: string;
  unit: string;
  quantity: number;
}) {
  return `${component.itemName} / ${component.sku || "-"} / ${component.unit || "-"} x ${component.quantity}`;
}

function formatAmount(value: number | null) {
  return value === null ? "-" : `￥${formatTwoDecimals(value)}`;
}

function formatWeight(value: number, scale: number) {
  return formatRawMaterialWeight(value, scale);
}

function displayDate(value: string | null) {
  const match = String(value ?? "").match(/^(\d{4}-\d{2}-\d{2})/);
  return match?.[1] ?? "-";
}

type ExportQueryParam = [string, string | number | null | undefined];

function buildExportUrl(path: string, params: readonly ExportQueryParam[]) {
  const searchParams = new URLSearchParams();
  for (const [key, value] of params) {
    if (value === null || value === undefined || value === "") continue;
    searchParams.append(key, String(value));
  }
  const query = searchParams.toString();
  return query ? `${path}?${query}` : path;
}

function queryParams<T extends string>(
  key: string,
  values: readonly T[],
): ExportQueryParam[] {
  return values.map((value) => [key, value]);
}

function textFilterOptions<T extends string>(
  values: readonly T[],
): Array<FilterOption<T>> {
  return values.map((value) => ({ value, label: value }));
}

function dateFilterOptions(
  values: readonly string[],
): Array<FilterOption<string>> {
  return values.map((value) => ({
    value,
    label: formatDateFilterLabel(value),
  }));
}

function monthFilterOptions(
  values: readonly string[],
): Array<FilterOption<string>> {
  return values.map((value) => ({ value, label: `${value}月` }));
}

function keepAvailableSelectedValues<T extends string>(
  selectedValues: readonly T[],
  availableValues: readonly T[],
) {
  const selectedSet = new Set(selectedValues);
  return availableValues.filter((value) => selectedSet.has(value));
}

function stringArraysEqual(left: readonly string[], right: readonly string[]) {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function today() {
  const date = new Date();
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") values[part.type] = part.value;
  }
  return `${values.year}-${values.month}-${values.day}`;
}

function movementNotesLabel(
  movement: Pick<Movement, "movementType" | "reason" | "notes">,
) {
  if (movement.movementType === "inbound") return movement.notes;
  return [movement.reason, movement.notes].filter(Boolean).join(" / ") || "-";
}

function movementCostLabel(
  value: number | null,
  costStatus: Movement["costStatus"],
) {
  return value === null && costStatus === "missing"
    ? "待补成本"
    : formatAmount(value);
}
