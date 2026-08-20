import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { CurrentUser } from "../types";

export type WarehouseView =
  | "inventory"
  | "manualInbound"
  | "rawMaterials"
  | "outbound"
  | "recycling"
  | "productOutbound"
  | "items"
  | "users"
  | "suppliers"
  | "movements";

export type WarehouseResource =
  | "departments"
  | "inventory"
  | "items"
  | "itemCategories"
  | "users"
  | "supplierOptions"
  | "supplierPurchases"
  | "recentInbounds"
  | "recentOutbounds"
  | "movements"
  | "productOutbounds"
  | "productOutboundDrafts"
  | "recyclingRecords"
  | "rawMaterialReceipts";

const allResources: WarehouseResource[] = [
  "departments",
  "inventory",
  "items",
  "itemCategories",
  "users",
  "supplierOptions",
  "supplierPurchases",
  "recentInbounds",
  "recentOutbounds",
  "movements",
  "productOutbounds",
  "productOutboundDrafts",
  "recyclingRecords",
  "rawMaterialReceipts",
];

export function useWarehouseData(
  currentUser: CurrentUser | null,
  selectedDepartmentId: number | null,
  view: WarehouseView,
) {
  const enabled = Boolean(currentUser);
  const scope = currentUser
    ? `${currentUser.id}:${currentUser.role}`
    : "anonymous";
  const departmentId =
    currentUser?.role === "boss"
      ? selectedDepartmentId
      : currentUser?.departmentId;
  const inventoryViews: WarehouseView[] = [
    "inventory",
    "outbound",
    "productOutbound",
    "items",
  ];

  const departments = useQuery({
    queryKey: ["departments", scope],
    queryFn: api.departments,
    enabled,
  });
  const warehouseDepartment = departments.data?.find(
    (department) => department.isWarehouse,
  );
  const canViewSupplierManagement = Boolean(
    currentUser?.role === "boss" ||
    currentUser?.departmentName === "库房" ||
    (currentUser?.departmentId &&
      currentUser.departmentId === warehouseDepartment?.id),
  );
  const isWarehouseStaff = Boolean(
    currentUser?.role === "staff" &&
    currentUser.departmentId &&
    (currentUser.departmentName === "库房" ||
      currentUser.departmentId === warehouseDepartment?.id),
  );
  const inventory = useQuery({
    queryKey: ["inventory", scope, departmentId],
    queryFn: () => api.inventory(departmentId),
    enabled: enabled && inventoryViews.includes(view),
  });
  const items = useQuery({
    queryKey: ["items", scope, departmentId],
    queryFn: () => api.items(departmentId),
    enabled: enabled && (view === "manualInbound" || view === "items"),
  });
  const itemCategories = useQuery({
    queryKey: ["itemCategories", scope],
    queryFn: api.itemCategories,
    enabled: enabled && view === "manualInbound",
  });
  const productOutbounds = useQuery({
    queryKey: ["productOutbounds", scope],
    queryFn: () => api.productOutbounds(),
    enabled: enabled && view === "productOutbound",
  });
  const productOutboundDrafts = useQuery({
    queryKey: ["productOutboundDrafts", scope],
    queryFn: api.productOutboundDrafts,
    enabled: enabled && view === "productOutbound",
  });
  const recyclingRecords = useQuery({
    queryKey: ["recyclingRecords", scope],
    queryFn: api.recyclingRecords,
    enabled: enabled && view === "recycling",
  });
  const users = useQuery({
    queryKey: ["users", scope],
    queryFn: api.users,
    enabled: enabled && currentUser?.role === "boss" && view === "users",
  });
  const supplierOptions = useQuery({
    queryKey: ["supplierOptions", scope],
    queryFn: api.supplierOptions,
    enabled: enabled && view === "manualInbound",
  });
  const supplierPurchases = useQuery({
    queryKey: ["supplierPurchases", scope],
    queryFn: api.supplierPurchases,
    enabled: enabled && canViewSupplierManagement && view === "suppliers",
  });
  const recentInbounds = useQuery({
    queryKey: ["recentInbounds", scope, departmentId],
    queryFn: api.recentInbounds,
    enabled:
      enabled &&
      currentUser?.role === "staff" &&
      Boolean(departmentId) &&
      view === "manualInbound",
    refetchOnWindowFocus: true,
  });
  const recentOutbounds = useQuery({
    queryKey: ["recentOutbounds", scope, departmentId],
    queryFn: api.recentOutbounds,
    enabled: enabled && isWarehouseStaff && view === "outbound",
    refetchOnWindowFocus: true,
  });
  const supplierRawMaterials = useQuery({
    queryKey: ["rawMaterialReceipts", "supplierManagement", scope],
    queryFn: () => api.rawMaterialReceipts(),
    enabled: enabled && canViewSupplierManagement && view === "suppliers",
  });
  const movements = useQuery({
    queryKey: ["movements", scope],
    queryFn: api.movements,
    enabled: enabled && currentUser?.role === "boss" && view === "movements",
  });

  const queries = [
    departments,
    inventory,
    items,
    itemCategories,
    productOutbounds,
    productOutboundDrafts,
    recyclingRecords,
    users,
    supplierOptions,
    supplierPurchases,
    supplierRawMaterials,
    movements,
  ];
  const queryError = queries.find((query) => query.error)?.error;

  return {
    departments: departments.data ?? [],
    inventory: inventory.data ?? [],
    items: items.data ?? [],
    itemCategories: itemCategories.data ?? [],
    productOutbounds: productOutbounds.data ?? [],
    productOutboundDrafts: productOutboundDrafts.data ?? [],
    recyclingRecords: recyclingRecords.data ?? [],
    users: users.data ?? [],
    supplierOptions: supplierOptions.data ?? [],
    supplierPurchases: supplierPurchases.data ?? [],
    recentInbounds: recentInbounds.data ?? [],
    recentInboundsLoading: recentInbounds.isLoading,
    recentInboundsError:
      recentInbounds.error instanceof Error
        ? recentInbounds.error.message
        : recentInbounds.error
          ? "近期入库记录加载失败"
          : "",
    refetchRecentInbounds: recentInbounds.refetch,
    recentOutbounds: recentOutbounds.data ?? [],
    recentOutboundsLoading: recentOutbounds.isLoading,
    recentOutboundsError:
      recentOutbounds.error instanceof Error
        ? recentOutbounds.error.message
        : recentOutbounds.error
          ? "近期出库记录加载失败"
          : "",
    refetchRecentOutbounds: recentOutbounds.refetch,
    supplierRawMaterials: supplierRawMaterials.data ?? [],
    movements: movements.data ?? [],
    queryError:
      queryError instanceof Error
        ? queryError.message
        : queryError
          ? "数据加载失败"
          : "",
  };
}

export function useWarehouseRefresh() {
  const queryClient = useQueryClient();

  return async (resources: WarehouseResource[] = allResources) => {
    await Promise.all(
      resources.map((resource) =>
        queryClient.invalidateQueries({ queryKey: [resource] }),
      ),
    );
  };
}
