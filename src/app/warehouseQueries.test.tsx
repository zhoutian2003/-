// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import type { CurrentUser } from "../types";
import { useWarehouseData } from "./warehouseQueries";

const user: CurrentUser = {
  id: 2,
  username: "warehouse",
  displayName: "库房",
  role: "staff",
  departmentId: 1,
  departmentName: "库房",
};

const boss: CurrentUser = {
  id: 1,
  username: "boss",
  displayName: "老板",
  role: "boss",
  departmentId: null,
  departmentName: null,
};

const electrician: CurrentUser = {
  id: 3,
  username: "diangong",
  displayName: "电工",
  role: "staff",
  departmentId: 2,
  departmentName: "电工组",
};

describe("warehouse queries", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    for (const method of [
      "departments",
      "inventory",
      "items",
      "itemCategories",
      "productOutbounds",
      "productOutboundDrafts",
      "recyclingRecords",
      "users",
      "supplierOptions",
      "supplierPurchases",
      "recentInbounds",
      "recentOutbounds",
      "rawMaterialReceipts",
      "movements",
    ] as const) {
      vi.spyOn(api, method).mockResolvedValue([] as never);
    }
  });

  it("loads only the data required by the active inventory page", async () => {
    const wrapper = queryWrapper();
    renderHook(() => useWarehouseData(user, null, "inventory"), { wrapper });

    await waitFor(() => expect(api.inventory).toHaveBeenCalledWith(1));
    expect(api.departments).toHaveBeenCalledOnce();
    expect(api.movements).not.toHaveBeenCalled();
  });

  it("loads production dependencies without loading unrelated administration data", async () => {
    const wrapper = queryWrapper();
    renderHook(() => useWarehouseData(user, null, "productOutbound"), {
      wrapper,
    });

    await waitFor(() => expect(api.productOutbounds).toHaveBeenCalledOnce());
    expect(api.inventory).toHaveBeenCalledWith(1);
    expect(api.productOutboundDrafts).toHaveBeenCalledOnce();
    expect(api.users).not.toHaveBeenCalled();
    expect(api.movements).not.toHaveBeenCalled();
  });

  it("loads supplier suggestions with the warehouse inbound form", async () => {
    const wrapper = queryWrapper();
    renderHook(() => useWarehouseData(user, null, "manualInbound"), {
      wrapper,
    });

    await waitFor(() => expect(api.supplierOptions).toHaveBeenCalledOnce());
    expect(api.recentInbounds).toHaveBeenCalledOnce();
    expect(api.items).toHaveBeenCalledWith(1);
    expect(api.itemCategories).toHaveBeenCalledOnce();
    expect(api.supplierPurchases).not.toHaveBeenCalled();
  });

  it("loads recent outbounds only for warehouse staff on the outbound page", async () => {
    const wrapper = queryWrapper();
    renderHook(() => useWarehouseData(user, null, "outbound"), { wrapper });

    await waitFor(() => expect(api.recentOutbounds).toHaveBeenCalledOnce());
    expect(api.inventory).toHaveBeenCalledWith(1);
    expect(api.recentInbounds).not.toHaveBeenCalled();
    expect(api.movements).not.toHaveBeenCalled();
  });

  it("does not load recent outbounds for bosses or other departments", async () => {
    const wrapper = queryWrapper();
    renderHook(() => useWarehouseData(electrician, null, "outbound"), {
      wrapper,
    });
    renderHook(() => useWarehouseData(boss, null, "outbound"), { wrapper });

    await waitFor(() => expect(api.departments).toHaveBeenCalled());
    expect(api.recentOutbounds).not.toHaveBeenCalled();
  });

  it("loads both supplier sources on the boss supplier page", async () => {
    const wrapper = queryWrapper();
    renderHook(() => useWarehouseData(boss, null, "suppliers"), { wrapper });

    await waitFor(() => expect(api.supplierPurchases).toHaveBeenCalledOnce());
    expect(api.rawMaterialReceipts).toHaveBeenCalledOnce();
    expect(api.supplierOptions).not.toHaveBeenCalled();
    expect(api.movements).not.toHaveBeenCalled();
    expect(api.inventory).not.toHaveBeenCalled();
    expect(api.recentInbounds).not.toHaveBeenCalled();
  });

  it("loads both supplier sources on the warehouse supplier page", async () => {
    const wrapper = queryWrapper();
    renderHook(() => useWarehouseData(user, null, "suppliers"), { wrapper });

    await waitFor(() => expect(api.supplierPurchases).toHaveBeenCalledOnce());
    expect(api.rawMaterialReceipts).toHaveBeenCalledOnce();
    expect(api.supplierOptions).not.toHaveBeenCalled();
    expect(api.movements).not.toHaveBeenCalled();
  });

  it("does not load supplier management for another department", async () => {
    const wrapper = queryWrapper();
    renderHook(() => useWarehouseData(electrician, null, "suppliers"), {
      wrapper,
    });

    await waitFor(() => expect(api.departments).toHaveBeenCalledOnce());
    expect(api.supplierPurchases).not.toHaveBeenCalled();
    expect(api.rawMaterialReceipts).not.toHaveBeenCalled();
  });
});

function queryWrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  };
}
