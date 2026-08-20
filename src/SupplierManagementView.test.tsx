// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api } from "./api";
import { ManualInboundView, SupplierManagementView } from "./App";
import type { RawMaterialReceipt, SupplierPurchase } from "./types";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("SupplierManagementView", () => {
  it("shows a dedicated empty state when no supplier records exist", () => {
    render(<SupplierManagementView purchases={[]} rawMaterials={[]} />);

    expect(screen.getByText("暂无供应商记录")).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: "辅料采购" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "原材料" }),
    ).not.toBeInTheDocument();
  });

  it("searches suppliers and keeps all-supplier tables independently paginated", async () => {
    const downloadExport = vi
      .spyOn(api, "downloadExport")
      .mockResolvedValue(undefined);
    const purchases = [
      ...Array.from({ length: 11 }, (_, index) =>
        purchase(index + 1, "甲供应商", `商品${index + 1}`),
      ),
      purchase(30, null, "历史商品"),
    ];
    const rawMaterials = [
      ...Array.from({ length: 11 }, (_, index) =>
        rawMaterial(index + 1, "甲供应商", `原材料${index + 1}`),
      ),
      rawMaterial(30, "乙供应商", "乙供应商原材料"),
    ];

    render(
      <SupplierManagementView
        purchases={purchases}
        rawMaterials={rawMaterials}
      />,
    );

    const purchaseSupplierFilter = screen.getByRole("button", {
      name: "辅料供应商",
    });
    const rawMaterialSupplierFilter = screen.getByRole("button", {
      name: "原材料供应商",
    });
    const yearFilter = screen.getByRole("button", { name: "年份" });
    const monthFilter = screen.getByRole("button", { name: "月份" });
    await waitFor(() => {
      expect(purchaseSupplierFilter).toHaveTextContent("全部供应商");
      expect(rawMaterialSupplierFilter).toHaveTextContent("全部供应商");
    });
    expect(
      yearFilter.compareDocumentPosition(monthFilter) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      monthFilter.compareDocumentPosition(rawMaterialSupplierFilter) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      rawMaterialSupplierFilter.compareDocumentPosition(
        purchaseSupplierFilter,
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const supplierTitles = screen.getByLabelText("当前筛选供应商");
    expect(supplierTitles.children[0]).toHaveTextContent("原材料：全部供应商");
    expect(supplierTitles.children[1]).toHaveTextContent("辅料：全部供应商");
    const rawMaterialAmountLabel = screen.getByText("原材料采购金额");
    const purchaseAmountLabel = screen.getByText("辅料采购金额");
    expect(
      rawMaterialAmountLabel.compareDocumentPosition(purchaseAmountLabel) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByText(/普通采购/)).not.toBeInTheDocument();

    const purchaseSection = screen
      .getByRole("heading", { name: "辅料采购" })
      .closest("section")!;
    const rawMaterialSection = screen
      .getByRole("heading", { name: "原材料" })
      .closest("section")!;
    expect(
      rawMaterialSection.compareDocumentPosition(purchaseSection) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    for (const header of [
      "日期",
      "供应商",
      "名称",
      "型号",
      "单位",
      "数量",
      "单价",
      "金额",
      "备注",
    ]) {
      expect(
        within(purchaseSection).getByRole("columnheader", { name: header }),
      ).toBeVisible();
    }
    for (const header of ["开单重量", "过磅重量", "下差", "供货单位"]) {
      expect(
        within(rawMaterialSection).getByRole("columnheader", { name: header }),
      ).toBeVisible();
    }

    expect(screen.queryByText("商品1")).not.toBeInTheDocument();
    expect(screen.queryByText("原材料1")).not.toBeInTheDocument();
    fireEvent.click(
      within(purchaseSection).getByRole("button", { name: "下一页" }),
    );
    expect(screen.getByText("商品1")).toBeVisible();
    expect(screen.queryByText("原材料1")).not.toBeInTheDocument();
    fireEvent.click(
      within(rawMaterialSection).getByRole("button", { name: "下一页" }),
    );
    expect(screen.getByText("原材料1")).toBeVisible();

    fireEvent.click(
      within(rawMaterialSection).getByRole("button", { name: "导出原材料" }),
    );
    await waitFor(() => expect(downloadExport).toHaveBeenCalledTimes(1));
    expect(downloadExport.mock.calls[0]?.[0]).toBe(
      "/api/export/supplier-raw-materials.xlsx",
    );

    fireEvent.click(rawMaterialSupplierFilter);
    const rawMaterialSupplierSearch = screen.getByRole("searchbox", {
      name: "搜索原材料供应商",
    });
    fireEvent.change(rawMaterialSupplierSearch, {
      target: { value: "不存在" },
    });
    const rawMaterialFilter =
      rawMaterialSupplierFilter.closest<HTMLElement>(".inventoryFilter")!;
    expect(
      within(rawMaterialFilter).getByText("未找到匹配供应商"),
    ).toBeVisible();
    expect(
      within(rawMaterialFilter).getByLabelText("全部供应商"),
    ).toBeVisible();
    expect(
      within(rawMaterialFilter).queryByLabelText("甲供应商"),
    ).not.toBeInTheDocument();
    fireEvent.change(rawMaterialSupplierSearch, {
      target: { value: "乙" },
    });
    expect(within(rawMaterialFilter).getByLabelText("乙供应商")).toBeVisible();
    expect(
      within(rawMaterialFilter).queryByLabelText("甲供应商"),
    ).not.toBeInTheDocument();
    fireEvent.click(within(rawMaterialFilter).getByLabelText("乙供应商"));
    await waitFor(() =>
      expect(rawMaterialSupplierFilter).toHaveTextContent("乙供应商"),
    );
    expect(purchaseSupplierFilter).toHaveTextContent("全部供应商");
    expect(screen.getByText("商品1")).toBeVisible();
    expect(
      within(rawMaterialSection).getByText("乙供应商原材料"),
    ).toBeVisible();

    fireEvent.click(
      within(purchaseSection).getByRole("button", { name: "导出辅料采购" }),
    );
    fireEvent.click(
      within(rawMaterialSection).getByRole("button", { name: "导出原材料" }),
    );
    await waitFor(() => expect(downloadExport).toHaveBeenCalledTimes(3));
    expect(downloadExport.mock.calls[1]?.[0]).toBe(
      "/api/export/supplier-purchases.xlsx",
    );
    expect(downloadExport.mock.calls[2]?.[0]).toContain(
      `/api/export/supplier-raw-materials.xlsx?supplier=${encodeURIComponent("乙供应商")}`,
    );

    fireEvent.click(rawMaterialSupplierFilter);
    expect(
      within(rawMaterialFilter).queryByLabelText("未填写供应商"),
    ).not.toBeInTheDocument();
    fireEvent.click(rawMaterialSupplierFilter);
    fireEvent.click(purchaseSupplierFilter);
    const purchaseFilter =
      purchaseSupplierFilter.closest<HTMLElement>(".inventoryFilter")!;
    expect(within(purchaseFilter).getByLabelText("全部供应商")).toBeVisible();
    expect(within(purchaseFilter).getByLabelText("未填写供应商")).toBeVisible();
    fireEvent.click(within(purchaseFilter).getByLabelText("甲供应商"));
    await waitFor(() =>
      expect(purchaseSupplierFilter).toHaveTextContent("甲供应商"),
    );
    expect(
      within(purchaseSection).queryByRole("columnheader", {
        name: "供应商",
      }),
    ).not.toBeInTheDocument();
  });

  it("shows newer business dates first across suppliers in both tables", () => {
    render(
      <SupplierManagementView
        purchases={[
          purchase(1, "甲供应商", "8月7日辅料", "2026-08-07T23:59:59"),
          purchase(2, "乙供应商", "8月8日辅料", "2026-08-08T00:00:00"),
        ]}
        rawMaterials={[
          rawMaterial(1, "甲供应商", "8月7日原材料", "2026-08-07"),
          rawMaterial(2, "乙供应商", "8月8日原材料", "2026-08-08"),
        ]}
      />,
    );

    const purchaseSection = screen
      .getByRole("heading", { name: "辅料采购" })
      .closest("section")!;
    const rawMaterialSection = screen
      .getByRole("heading", { name: "原材料" })
      .closest("section")!;
    const newerPurchaseRow = within(purchaseSection)
      .getByText("8月8日辅料")
      .closest("tr")!;
    const olderPurchaseRow = within(purchaseSection)
      .getByText("8月7日辅料")
      .closest("tr")!;
    const newerRawMaterialRow = within(rawMaterialSection)
      .getByText("8月8日原材料")
      .closest("tr")!;
    const olderRawMaterialRow = within(rawMaterialSection)
      .getByText("8月7日原材料")
      .closest("tr")!;

    expect(
      newerPurchaseRow.compareDocumentPosition(olderPurchaseRow) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      newerRawMaterialRow.compareDocumentPosition(olderRawMaterialRow) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("keeps both tables visible when only raw-material suppliers exist", async () => {
    render(
      <SupplierManagementView
        purchases={[]}
        rawMaterials={[rawMaterial(1, "原料专用供应商", "原料记录")]}
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "原材料供应商" }),
      ).toHaveTextContent("全部供应商"),
    );
    const purchaseSection = screen
      .getByRole("heading", { name: "辅料采购" })
      .closest("section")!;
    const rawMaterialSection = screen
      .getByRole("heading", { name: "原材料" })
      .closest("section")!;
    expect(within(purchaseSection).getByText("暂无辅料采购记录")).toBeVisible();
    expect(within(rawMaterialSection).getByText("原料记录")).toBeVisible();
  });

  it("limits supplier choices to selected years and resets unavailable choices", async () => {
    render(
      <SupplierManagementView
        purchases={[
          purchase(1, "甲供应商", "甲商品", "2026-07-10T08:00:00"),
          purchase(2, "乙供应商", "乙商品", "2025-07-10T08:00:00"),
          purchase(3, null, "未填写商品", "2025-07-11T08:00:00"),
        ]}
        rawMaterials={[
          rawMaterial(1, "甲供应商", "甲原料", "2026-07-10"),
          rawMaterial(2, "丙供应商", "丙原料", "2025-07-10"),
        ]}
      />,
    );

    const rawMaterialSupplierFilter = screen.getByRole("button", {
      name: "原材料供应商",
    });
    fireEvent.click(rawMaterialSupplierFilter);
    fireEvent.click(
      within(
        rawMaterialSupplierFilter.closest<HTMLElement>(".inventoryFilter")!,
      ).getByLabelText("甲供应商"),
    );
    await waitFor(() =>
      expect(rawMaterialSupplierFilter).toHaveTextContent("甲供应商"),
    );

    fireEvent.click(screen.getByRole("button", { name: "年份" }));
    fireEvent.click(screen.getByLabelText("2025年"));

    await waitFor(() =>
      expect(rawMaterialSupplierFilter).toHaveTextContent("全部供应商"),
    );
    expect(screen.getByText("丙原料")).toBeVisible();
    expect(screen.queryByText("甲原料")).not.toBeInTheDocument();

    fireEvent.click(rawMaterialSupplierFilter);
    const rawMaterialFilter =
      rawMaterialSupplierFilter.closest<HTMLElement>(".inventoryFilter")!;
    expect(within(rawMaterialFilter).getByLabelText("丙供应商")).toBeVisible();
    expect(
      within(rawMaterialFilter).queryByLabelText("甲供应商"),
    ).not.toBeInTheDocument();
    fireEvent.click(rawMaterialSupplierFilter);

    const purchaseSupplierFilter = screen.getByRole("button", {
      name: "辅料供应商",
    });
    fireEvent.click(purchaseSupplierFilter);
    const purchaseFilter =
      purchaseSupplierFilter.closest<HTMLElement>(".inventoryFilter")!;
    expect(within(purchaseFilter).getByLabelText("乙供应商")).toBeVisible();
    expect(within(purchaseFilter).getByLabelText("未填写供应商")).toBeVisible();
    expect(
      within(purchaseFilter).queryByLabelText("甲供应商"),
    ).not.toBeInTheDocument();
  });

  it("filters both sources by dynamic months and keeps exports in sync", async () => {
    const downloadExport = vi
      .spyOn(api, "downloadExport")
      .mockResolvedValue(undefined);
    render(
      <SupplierManagementView
        purchases={[
          purchase(1, "七月供应商", "七月商品", "2026-07-10T08:00:00"),
          purchase(2, "八月供应商", "八月商品", "2026-08-10T08:00:00"),
          purchase(3, "历史供应商", "历史商品", "2025-09-10T08:00:00"),
        ]}
        rawMaterials={[
          rawMaterial(1, "七月供应商", "七月原料", "2026-07-10"),
          rawMaterial(2, "八月供应商", "八月原料", "2026-08-10"),
          rawMaterial(3, "历史供应商", "历史原料", "2025-09-10"),
        ]}
      />,
    );

    const rawMaterialSupplierFilter = screen.getByRole("button", {
      name: "原材料供应商",
    });
    fireEvent.click(rawMaterialSupplierFilter);
    fireEvent.click(screen.getByLabelText("八月供应商"));
    await waitFor(() =>
      expect(rawMaterialSupplierFilter).toHaveTextContent("八月供应商"),
    );

    fireEvent.click(screen.getByRole("button", { name: "年份" }));
    fireEvent.click(screen.getByLabelText("2026年"));
    const monthFilter = screen.getByRole("button", { name: "月份" });
    fireEvent.click(monthFilter);
    expect(screen.getByLabelText("07月")).toBeVisible();
    expect(screen.getByLabelText("08月")).toBeVisible();
    expect(screen.queryByLabelText("09月")).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("07月"));

    await waitFor(() => {
      expect(rawMaterialSupplierFilter).toHaveTextContent("全部供应商");
      expect(screen.getByText("七月商品")).toBeVisible();
      expect(screen.getByText("七月原料")).toBeVisible();
    });
    expect(screen.queryByText("八月商品")).not.toBeInTheDocument();
    expect(screen.queryByText("八月原料")).not.toBeInTheDocument();
    expect(screen.queryByText("历史商品")).not.toBeInTheDocument();
    expect(screen.queryByText("历史原料")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "导出辅料采购" }));
    fireEvent.click(screen.getByRole("button", { name: "导出原材料" }));
    await waitFor(() => expect(downloadExport).toHaveBeenCalledTimes(2));
    expect(downloadExport.mock.calls[0]?.[0]).toBe(
      "/api/export/supplier-purchases.xlsx?year=2026&month=07",
    );
    expect(downloadExport.mock.calls[1]?.[0]).toBe(
      "/api/export/supplier-raw-materials.xlsx?year=2026&month=07",
    );

    fireEvent.click(screen.getByLabelText("08月"));
    await waitFor(() => expect(monthFilter).toHaveTextContent("2"));
    expect(screen.getByText("八月商品")).toBeVisible();
    expect(screen.getByText("八月原料")).toBeVisible();
  });

  it("uses consistent custom suggestions for all manual inbound fields", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <ManualInboundView
          items={[
            {
              id: 1,
              departmentId: 1,
              departmentName: "库房",
              name: "防护手套",
              sku: "ST-001",
              category: "劳保用品",
              unit: "双",
              minStock: 5,
              requiresRecycling: false,
              notes: "",
            },
          ]}
          categories={[
            {
              id: 1,
              name: "劳保用品",
              createdAt: "2026-08-01T00:00:00.000Z",
              updatedAt: "2026-08-01T00:00:00.000Z",
            },
          ]}
          suppliers={[{ id: 1, name: "已有供应商" }]}
          recentInboundGroups={[]}
          recentInboundLoading={false}
          recentInboundError=""
          onRefreshRecentInbounds={vi.fn().mockResolvedValue(undefined)}
          onSubmit={vi.fn().mockResolvedValue(true)}
          onUpdate={vi.fn().mockResolvedValue(true)}
          onLoadHistory={vi.fn().mockResolvedValue([])}
          onDownloadTemplate={vi.fn().mockResolvedValue(undefined)}
          onPreviewImport={vi.fn().mockResolvedValue(null)}
          onCommitImportSheet={vi.fn().mockResolvedValue(null)}
          busy={false}
        />
      </QueryClientProvider>,
    );

    const categoryInput = screen.getByRole("combobox", { name: "品种类别" });
    const itemInput = screen.getByRole("combobox", { name: "商品" });
    const supplierInput = screen.getByRole("combobox", { name: "供应商" });

    for (const input of [categoryInput, itemInput, supplierInput]) {
      expect(input).toHaveAttribute("aria-autocomplete", "list");
      expect(input).not.toHaveAttribute("list");
    }
    expect(supplierInput).toBeRequired();
    expect(document.querySelector("datalist")).not.toBeInTheDocument();

    fireEvent.change(categoryInput, { target: { value: "劳保" } });
    const categoryOption = screen.getByRole("option", { name: "劳保用品" });
    expect(categoryOption).toHaveClass("autocompleteOption");
    fireEvent.mouseDown(categoryOption);
    expect(categoryInput).toHaveValue("劳保用品");

    fireEvent.change(itemInput, { target: { value: "手套" } });
    expect(screen.getByRole("option", { name: "防护手套" })).toBeVisible();
    fireEvent.keyDown(itemInput, { key: "ArrowDown" });
    fireEvent.keyDown(itemInput, { key: "Enter" });
    expect(itemInput).toHaveValue("防护手套");

    fireEvent.change(supplierInput, { target: { value: "已有" } });
    const supplierOption = screen.getByRole("option", {
      name: "已有供应商",
    });
    fireEvent.mouseDown(supplierOption);
    expect(supplierInput).toHaveValue("已有供应商");

    fireEvent.change(supplierInput, { target: { value: "新供应商" } });
    fireEvent.blur(supplierInput);
    expect(supplierInput).toHaveValue("新供应商");
  });
});

function purchase(
  id: number,
  supplierName: string | null,
  itemName: string,
  purchasedAt = "2026-07-10T08:00:00",
): SupplierPurchase {
  return {
    id,
    supplierName,
    purchasedAt,
    itemName,
    sku: `M-${id}`,
    unit: "件",
    quantity: 1,
    unitPrice: 10,
    amount: 10,
    notes: "",
  };
}

function rawMaterial(
  id: number,
  supplierName: string,
  name: string,
  receiptDate = "2026-07-10",
): RawMaterialReceipt {
  return {
    id,
    receiptDate,
    vehicleNumber: `渝A${String(id).padStart(5, "0")}`,
    documentWeight: 10,
    documentWeightScale: 3,
    amount: 200,
    knownAmount: 200,
    unpricedGroupCount: 0,
    weighbridgeWeight: 10.2,
    weighbridgeWeightScale: 3,
    weightDifference: 0.2,
    weightDifferenceScale: 3,
    groups: [
      {
        id: id * 10,
        receiptId: id,
        position: 0,
        name,
        supplierName,
        documentWeight: 10,
        documentWeightScale: 3,
        unitPrice: 20,
        amount: 200,
        weighbridgeWeight: 10.2,
        weighbridgeWeightScale: 3,
        weightDifference: 0.2,
        weightDifferenceScale: 3,
        lines: [
          {
            id: id * 100,
            groupId: id * 10,
            position: 0,
            specification: `R-${id}`,
            unit: "吨",
            quantity: 1,
          },
        ],
      },
    ],
    createdByName: "库房",
    updatedByName: "库房",
    createdAt: `${receiptDate}T08:00:00`,
    updatedAt: `${receiptDate}T08:00:00`,
  };
}
