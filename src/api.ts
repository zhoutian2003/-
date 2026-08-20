import type {
  CurrentUser,
  DepartmentRecentInboundGroup,
  DepartmentRecentOutboundRecord,
  Department,
  InventoryFlow,
  InventoryRow,
  Item,
  ItemCategory,
  ManagedUser,
  Movement,
  ProductOutbound,
  ProductOutboundDraft,
  PurchaseInboundAudit,
  PurchaseInboundSnapshot,
  RawMaterialReceipt,
  RawMaterialReceiptAudit,
  RecyclingRecord,
  SupplierOption,
  SupplierPurchase,
  UsagePerson,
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
  RawMaterialReceiptFilters,
  RawMaterialReceiptInput,
  UserInput,
  UserUpdateInput,
} from "../shared/contracts";

interface RequestOptions extends RequestInit {
  json?: unknown;
}

interface ProductOutboundQuery {
  departmentIds?: Array<number | string>;
  dates?: string[];
}

const ACCESS_TOKEN_STORAGE_KEY = "warehouse_access_token";

function getAccessToken() {
  if (typeof window === "undefined") return null;
  return window.sessionStorage.getItem(ACCESS_TOKEN_STORAGE_KEY);
}

function setAccessToken(token: string) {
  if (typeof window !== "undefined") {
    window.sessionStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, token);
  }
}

function clearAccessToken() {
  if (typeof window !== "undefined") {
    window.sessionStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY);
  }
}

async function authenticatedFetch(
  url: string,
  options: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(options.headers);
  const accessToken = getAccessToken();
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);

  const response = await fetch(url, {
    ...options,
    credentials: "omit",
    headers,
  });

  if (!response.ok) {
    if (response.status === 401) clearAccessToken();
    const payload = (await response.json().catch(() => null)) as {
      error?: unknown;
    } | null;
    const error =
      typeof payload?.error === "string" && payload.error
        ? payload.error
        : response.statusText || "请求失败";
    throw new Error(error);
  }

  return response;
}

async function request<T>(
  url: string,
  options: RequestOptions = {},
): Promise<T> {
  const { json, ...requestOptions } = options;
  const headers = new Headers(options.headers);
  headers.set("Content-Type", "application/json");
  const response = await authenticatedFetch(url, {
    ...requestOptions,
    headers,
    body: json === undefined ? options.body : JSON.stringify(json),
  });
  return response.json() as Promise<T>;
}

function exportFilename(response: Response) {
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const encodedFilename = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disposition);
  if (encodedFilename?.[1]) {
    try {
      return decodeURIComponent(
        encodedFilename[1].trim().replace(/^"|"$/g, ""),
      );
    } catch {
      // Fall through to the plain filename or the default below.
    }
  }

  const plainFilename = /filename\s*=\s*(?:"([^"]+)"|([^;]+))/i.exec(
    disposition,
  );
  return (
    plainFilename?.[1]?.trim() || plainFilename?.[2]?.trim() || "导出.xlsx"
  );
}

async function downloadExport(url: string) {
  const response = await authenticatedFetch(url);
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = exportFilename(response);
  link.hidden = true;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    URL.revokeObjectURL(objectUrl);
  }
}

async function uploadPurchaseWorkbook<T>(
  url: string,
  file: File,
  fingerprint?: string,
) {
  const legacyXls = file.name.toLocaleLowerCase().endsWith(".xls");
  const headers = new Headers({
    "Content-Type": legacyXls
      ? "application/vnd.ms-excel"
      : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "X-File-Name": encodeURIComponent(file.name),
  });
  if (fingerprint) headers.set("X-Import-Fingerprint", fingerprint);
  const response = await authenticatedFetch(url, {
    method: "POST",
    headers,
    body: file,
  });
  return response.json() as Promise<T>;
}

function departmentQuery(departmentId?: number | null) {
  return departmentId
    ? `?departmentId=${encodeURIComponent(String(departmentId))}`
    : "";
}

function productOutboundQuery(query: ProductOutboundQuery = {}) {
  const params = new URLSearchParams();
  for (const departmentId of query.departmentIds ?? [])
    params.append("departmentId", String(departmentId));
  for (const date of query.dates ?? []) params.append("date", date);
  const raw = params.toString();
  return raw ? `?${raw}` : "";
}

function rawMaterialReceiptQuery(filters: RawMaterialReceiptFilters = {}) {
  const params = new URLSearchParams();
  if (filters.startDate) params.set("startDate", filters.startDate);
  if (filters.endDate) params.set("endDate", filters.endDate);
  const raw = params.toString();
  return raw ? `?${raw}` : "";
}

export const api = {
  downloadExport,
  session: () => {
    if (!getAccessToken()) return Promise.resolve({ user: null });
    return request<{ user: CurrentUser | null }>("/api/auth/session");
  },
  login: async (username: string, password: string) => {
    const response = await request<{
      user: CurrentUser;
      accessToken: string;
    }>("/api/auth/token", {
      method: "POST",
      json: { username, password },
    });
    setAccessToken(response.accessToken);
    return { user: response.user };
  },
  logout: async () => {
    try {
      return await request<{ ok: true }>("/api/auth/logout", {
        method: "POST",
      });
    } finally {
      clearAccessToken();
    }
  },
  departments: () => request<Department[]>("/api/departments"),
  inventory: (departmentId?: number | null) =>
    request<InventoryRow[]>(`/api/inventory${departmentQuery(departmentId)}`),
  inventoryFlow: (itemId: number) =>
    request<InventoryFlow>(`/api/inventory/${itemId}/movements`),
  itemCategories: () => request<ItemCategory[]>("/api/item-categories"),
  deleteItemCategory: (id: number) =>
    request<{ id: number; deleted: boolean }>(`/api/item-categories/${id}`, {
      method: "DELETE",
    }),
  users: () => request<ManagedUser[]>("/api/users"),
  createUser: (payload: UserInput) =>
    request<ManagedUser>("/api/users", { method: "POST", json: payload }),
  updateUser: (id: number, payload: UserUpdateInput) =>
    request<ManagedUser>(`/api/users/${id}`, {
      method: "PATCH",
      json: payload,
    }),
  resetUserPassword: (id: number, password: string) =>
    request<ManagedUser>(`/api/users/${id}/password`, {
      method: "POST",
      json: { password },
    }),
  deleteUser: (id: number) =>
    request<{ id: number; deleted: boolean }>(`/api/users/${id}`, {
      method: "DELETE",
    }),
  items: (departmentId?: number | null) =>
    request<Item[]>(`/api/items${departmentQuery(departmentId)}`),
  usagePeople: () => request<UsagePerson[]>("/api/usage-people"),
  saveItem: (item: ItemInput) =>
    request<Item>("/api/items", { method: "POST", json: item }),
  deleteItem: (id: number) =>
    request<{ id: number; deleted: boolean }>(`/api/items/${id}`, {
      method: "DELETE",
    }),
  manualInbound: (payload: ManualInboundInput) =>
    request<Movement>("/api/inbound/manual", { method: "POST", json: payload }),
  updatePurchaseInbound: (id: number, payload: PurchaseInboundUpdateInput) =>
    request<PurchaseInboundSnapshot>(`/api/inbound/${id}`, {
      method: "PUT",
      json: payload,
    }),
  purchaseInboundHistory: (id: number) =>
    request<PurchaseInboundAudit[]>(`/api/inbound/${id}/history`),
  recentInbounds: () =>
    request<DepartmentRecentInboundGroup[]>("/api/inbound/recent"),
  downloadPurchaseImportTemplate: () =>
    downloadExport("/api/inbound/import/template.xlsx"),
  previewPurchaseWorkbook: (file: File) =>
    uploadPurchaseWorkbook<PurchaseWorkbookPreview>(
      "/api/inbound/import/preview",
      file,
    ),
  commitPurchaseImportSheet: (
    file: File,
    sheetName: string,
    fingerprint: string,
  ) =>
    uploadPurchaseWorkbook<PurchaseSheetCommitResult>(
      `/api/inbound/import/commit?sheetName=${encodeURIComponent(sheetName)}`,
      file,
      fingerprint,
    ),
  rawMaterialReceipts: (filters?: RawMaterialReceiptFilters) =>
    request<RawMaterialReceipt[]>(
      `/api/raw-material-receipts${rawMaterialReceiptQuery(filters)}`,
    ),
  createRawMaterialReceipt: (payload: RawMaterialReceiptInput) =>
    request<RawMaterialReceipt>("/api/raw-material-receipts", {
      method: "POST",
      json: payload,
    }),
  updateRawMaterialReceipt: (id: number, payload: RawMaterialReceiptInput) =>
    request<RawMaterialReceipt>(`/api/raw-material-receipts/${id}`, {
      method: "PUT",
      json: payload,
    }),
  rawMaterialReceiptHistory: (id: number) =>
    request<RawMaterialReceiptAudit[]>(
      `/api/raw-material-receipts/${id}/history`,
    ),
  rawMaterialReceiptExportUrl: (filters?: RawMaterialReceiptFilters) =>
    `/api/export/raw-material-receipts.xlsx${rawMaterialReceiptQuery(filters)}`,
  outbound: (payload: OutboundInput) =>
    request<Movement>("/api/outbound", { method: "POST", json: payload }),
  batchOutbound: (payload: BatchOutboundInput) =>
    request<Movement[]>("/api/outbound/batch", {
      method: "POST",
      json: payload,
    }),
  recentOutbounds: () =>
    request<DepartmentRecentOutboundRecord[]>("/api/outbound/recent"),
  productOutbound: (payload: ProductOutboundDraftInput) =>
    request<ProductOutboundDraft>("/api/product-outbounds", {
      method: "POST",
      json: payload,
    }),
  productOutboundDrafts: () =>
    request<ProductOutboundDraft[]>("/api/product-outbound-drafts"),
  createProductOutboundDraft: (payload: ProductOutboundDraftInput) =>
    request<ProductOutboundDraft>("/api/product-outbound-drafts", {
      method: "POST",
      json: payload,
    }),
  updateProductOutboundDraft: (
    id: number,
    payload: ProductOutboundDraftInput,
  ) =>
    request<ProductOutboundDraft>(`/api/product-outbound-drafts/${id}`, {
      method: "PATCH",
      json: payload,
    }),
  confirmProductOutboundDraft: (id: number) =>
    request<ProductOutbound>(`/api/product-outbound-drafts/${id}/confirm`, {
      method: "POST",
    }),
  cancelProductOutboundDraft: (id: number) =>
    request<ProductOutboundDraft>(`/api/product-outbound-drafts/${id}/cancel`, {
      method: "POST",
    }),
  productOutbounds: (query?: ProductOutboundQuery) =>
    request<ProductOutbound[]>(
      `/api/product-outbounds${productOutboundQuery(query)}`,
    ),
  recyclingRecords: () => request<RecyclingRecord[]>("/api/recycling-records"),
  recoverRecyclingRecord: (id: number, recoveredAt: string, quantity: number) =>
    request<RecyclingRecord>(`/api/recycling-records/${id}/recover`, {
      method: "POST",
      json: { recoveredAt, quantity },
    }),
  recoverRecyclingRecordGroup: (
    recordIds: number[],
    recoveredAt: string,
    quantity: number,
  ) =>
    request<{ recovered: RecyclingRecord[] }>(
      "/api/recycling-records/recover-group",
      {
        method: "POST",
        json: { recordIds, recoveredAt, quantity },
      },
    ),
  movements: () => request<Movement[]>("/api/movements"),
  supplierOptions: () => request<SupplierOption[]>("/api/suppliers"),
  supplierPurchases: () =>
    request<SupplierPurchase[]>("/api/supplier-purchases"),
};
