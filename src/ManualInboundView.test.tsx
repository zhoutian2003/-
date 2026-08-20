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
import type { ComponentProps } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ManualInboundView } from "./App";
import type { DepartmentRecentInboundGroup } from "./types";

type ManualInboundViewProps = ComponentProps<typeof ManualInboundView>;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ManualInboundView price and amount calculations", () => {
  it("calculates in both directions and follows the last edited field", () => {
    renderView();
    const quantity = screen.getByLabelText("数量");
    const unitPrice = screen.getByLabelText("单价") as HTMLInputElement;
    const totalAmount = screen.getByLabelText("金额") as HTMLInputElement;

    expect(unitPrice).toBeRequired();
    expect(totalAmount).toBeRequired();

    fireEvent.change(unitPrice, { target: { value: "12.5" } });
    expect(totalAmount.value).toBe("12.50");

    fireEvent.change(quantity, { target: { value: "2" } });
    expect(unitPrice.value).toBe("12.5");
    expect(totalAmount.value).toBe("25.00");

    fireEvent.change(totalAmount, { target: { value: "30" } });
    expect(unitPrice.value).toBe("15.00");

    fireEvent.change(quantity, { target: { value: "3" } });
    expect(unitPrice.value).toBe("10.00");
    expect(totalAmount.value).toBe("30");

    fireEvent.change(unitPrice, { target: { value: "4" } });
    expect(totalAmount.value).toBe("12.00");

    fireEvent.change(quantity, { target: { value: "0" } });
    expect(unitPrice.value).toBe("4");
    expect(totalAmount.value).toBe("");

    fireEvent.change(quantity, { target: { value: "3" } });
    expect(totalAmount.value).toBe("12.00");

    fireEvent.change(unitPrice, { target: { value: "" } });
    expect(unitPrice.value).toBe("");
    expect(totalAmount.value).toBe("");

    fireEvent.change(totalAmount, { target: { value: "0" } });
    expect(unitPrice.value).toBe("0.00");
    expect(totalAmount.value).toBe("0");
  });

  it("submits a zero-priced inbound with the entered unit price", async () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    renderView({ onSubmit });

    fireEvent.change(screen.getByRole("combobox", { name: "品种类别" }), {
      target: { value: "赠品" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "商品" }), {
      target: { value: "零价商品" },
    });
    fireEvent.change(screen.getByLabelText("单位"), {
      target: { value: "件" },
    });
    fireEvent.change(screen.getByLabelText("数量"), {
      target: { value: "2" },
    });
    fireEvent.change(screen.getByLabelText("单价"), {
      target: { value: "0" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "供应商" }), {
      target: { value: "赠品供应商" },
    });
    fireEvent.click(screen.getByRole("button", { name: "登记入库" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    const payload = onSubmit.mock.calls[0][0];
    expect(payload).toEqual(
      expect.objectContaining({
        itemName: "零价商品",
        quantity: 2,
        unitPrice: 0,
        supplierName: "赠品供应商",
        totalAmount: 0,
        requiresRecycling: false,
      }),
    );
    expect(confirm).toHaveBeenCalledWith(
      expect.stringContaining("单价 0 元，金额 0.00 元"),
    );
    expect(confirm).toHaveBeenCalledWith(
      expect.stringContaining("回收属性：无需回收"),
    );
    expect(
      screen.getByText(
        "现有商品必须与商品维护设置一致；新商品首次入库必须明确填写。",
      ),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByLabelText("单价")).toHaveValue(null);
      expect(screen.getByLabelText("金额")).toHaveValue(null);
    });
  });

  it("shows manual and Excel records with per-row edit controls", async () => {
    const onRefreshRecentInbounds = vi.fn().mockResolvedValue(undefined);
    renderView({
      recentInboundGroups: [recentManualGroup(), recentExcelGroup()],
      onRefreshRecentInbounds,
    });

    expect(screen.getByText("库房近 7 天入库登记")).toBeInTheDocument();
    const table = screen.getByRole("table", {
      name: "库房近 7 天入库登记",
    });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual([
      "购买日期",
      "品种类别",
      "商品",
      "规格",
      "数量",
      "单位",
      "单价",
      "金额",
      "供应商",
      "是否回收",
      "登记人",
      "备注",
      "操作",
    ]);
    const rows = within(table).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("手工商品");
    expect(rows[1]).toHaveTextContent("库房甲");
    expect(rows[1]).toHaveTextContent("2026-08-01");
    const manualCells = within(rows[1]).getAllByRole("cell");
    expect(manualCells[6]).toHaveTextContent(/^￥12.50$/);
    expect(manualCells[7]).toHaveTextContent(/^￥25.00$/);
    const skuCell = within(rows[1])
      .getByText("YHWR3*2.5+1*8.0mm")
      .closest("td");
    expect(skuCell).toHaveClass("recentInboundSkuCell");
    expect(skuCell?.nextElementSibling).toHaveTextContent("2");
    expect(rows[2]).toHaveTextContent("批量商品");
    expect(rows[2]).toHaveTextContent("库房乙");
    const excelCells = within(rows[2]).getAllByRole("cell");
    expect(excelCells[4]).toHaveTextContent(/^3$/);
    expect(excelCells[6]).toHaveTextContent(/^￥5.13$/);
    expect(excelCells[7]).toHaveTextContent(/^￥15.38$/);
    expect(within(table).queryByText(/单笔入库|Excel 批次/)).toBeNull();
    expect(screen.queryByText("登记时间")).toBeNull();
    expect(screen.queryByText("源行")).toBeNull();
    expect(screen.queryByText("采购导入.xlsx")).toBeNull();
    expect(screen.queryByText("八月采购")).toBeNull();
    expect(screen.queryByText("#101")).toBeNull();
    expect(screen.getAllByRole("button", { name: /^修改 / })).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /删除|作废|导出/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await waitFor(() => expect(onRefreshRecentInbounds).toHaveBeenCalledOnce());
  });

  it("edits an unused inbound, requires a reason, and can create a new item", async () => {
    const onUpdate = vi.fn().mockResolvedValue(true);
    const onLoadHistory = vi.fn().mockResolvedValue([]);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    renderView({
      recentInboundGroups: [recentManualGroup()],
      onUpdate,
      onLoadHistory,
    });

    fireEvent.click(screen.getByRole("button", { name: "修改 手工商品" }));
    const dialog = screen.getByRole("dialog", { name: "修改采购入库" });
    expect(dialog).toHaveTextContent("登记人 库房甲");
    expect(dialog).toHaveTextContent("登记时间 2026-08-04 10:30:00");
    await waitFor(() => expect(onLoadHistory).toHaveBeenCalledWith(101));

    fireEvent.change(
      within(dialog).getByRole("combobox", { name: "品种类别" }),
      {
        target: { value: "劳保用品" },
      },
    );
    fireEvent.change(within(dialog).getByRole("combobox", { name: "商品" }), {
      target: { value: "新防护手套" },
    });
    fireEvent.change(within(dialog).getByLabelText("规格"), {
      target: { value: "XL" },
    });
    fireEvent.change(within(dialog).getByLabelText("单位"), {
      target: { value: "双" },
    });
    fireEvent.change(within(dialog).getByLabelText("数量"), {
      target: { value: "3.5" },
    });
    fireEvent.change(within(dialog).getByLabelText("单价"), {
      target: { value: "4" },
    });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "供应商" }), {
      target: { value: "新供应商" },
    });
    fireEvent.change(within(dialog).getByLabelText("购买日期"), {
      target: { value: "2026-08-03" },
    });
    fireEvent.click(within(dialog).getByLabelText("需要回收"));
    fireEvent.change(within(dialog).getByLabelText("备注"), {
      target: { value: "修正采购资料" },
    });
    fireEvent.change(within(dialog).getByLabelText("修改原因"), {
      target: { value: "录入商品错误" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存修改" }));

    await waitFor(() => expect(onUpdate).toHaveBeenCalledOnce());
    expect(onUpdate).toHaveBeenCalledWith(101, {
      itemId: undefined,
      category: "劳保用品",
      itemName: "新防护手套",
      sku: "XL",
      unit: "双",
      quantity: 3.5,
      unitPrice: 4,
      supplierName: "新供应商",
      totalAmount: 14,
      purchasedAt: "2026-08-03",
      requiresRecycling: false,
      notes: "修正采购资料",
      changeReason: "录入商品错误",
    });
    expect(confirm).toHaveBeenCalledWith(
      expect.stringContaining("修改原因：录入商品错误"),
    );
  });

  it("fills maintained item data when selecting an existing product", () => {
    renderView({
      recentInboundGroups: [recentManualGroup()],
      items: [
        {
          id: 301,
          departmentId: 1,
          departmentName: "库房",
          name: "已有防护手套",
          sku: "GLOVE-XL",
          category: "劳保用品",
          unit: "双",
          minStock: 0,
          requiresRecycling: false,
          notes: "",
        },
      ],
    });

    fireEvent.click(screen.getByRole("button", { name: "修改 手工商品" }));
    const dialog = screen.getByRole("dialog", { name: "修改采购入库" });
    const itemInput = within(dialog).getByRole("combobox", { name: "商品" });
    fireEvent.change(itemInput, { target: { value: "防护手套" } });
    fireEvent.mouseDown(
      within(dialog).getByRole("option", { name: "已有防护手套" }),
    );

    expect(
      within(dialog).getByRole("combobox", { name: "品种类别" }),
    ).toHaveValue("劳保用品");
    expect(itemInput).toHaveValue("已有防护手套");
    expect(within(dialog).getByLabelText("规格")).toHaveValue("GLOVE-XL");
    expect(within(dialog).getByLabelText("单位")).toHaveValue("双");
    expect(within(dialog).getByLabelText("需要回收")).not.toBeChecked();
  });

  it("disables modification and explains when the inbound batch was used", () => {
    const group = recentManualGroup();
    group.records[0] = {
      ...group.records[0],
      canEdit: false,
      editBlockedReason: "本笔入库已有数量被后续领用，不能修改",
      usageStatus: "consumed",
    };
    renderView({ recentInboundGroups: [group] });

    const button = screen.getByRole("button", { name: "修改 手工商品" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute(
      "title",
      "本笔入库已有数量被后续领用，不能修改",
    );
    expect(screen.getByText("已使用")).toBeVisible();
  });

  it("orders hidden submission times newest-first and paginates ten records", () => {
    const group = recentExcelGroup();
    group.rowCount = 12;
    group.records = Array.from({ length: 12 }, (_, index) => ({
      ...group.records[0],
      id: index + 1,
      registeredAt: "2026-08-04 09:00:00",
      itemName: `批量商品 ${index + 1}`,
    }));
    renderView({ recentInboundGroups: [group] });

    expect(screen.getByText("批量商品 12")).toBeInTheDocument();
    expect(screen.getByText("批量商品 3")).toBeInTheDocument();
    expect(screen.queryByText("批量商品 2")).toBeNull();
    expect(screen.getByText(/共 12 条，每页 10 行/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    expect(screen.getByText("批量商品 2")).toBeInTheDocument();
    expect(screen.getByText("批量商品 1")).toBeInTheDocument();
    expect(screen.queryByText("批量商品 12")).toBeNull();
  });

  it("shows the recent-inbound loading state inside the table", () => {
    renderView({ recentInboundLoading: true });

    const message = screen.getByText("正在加载近期入库记录…");
    expect(message.closest("table")).toHaveAccessibleName(
      "库房近 7 天入库登记",
    );
  });

  it("shows the recent-inbound empty state inside the table", () => {
    renderView();

    const message = screen.getByText("近 7 天暂无入库登记");
    expect(message.closest("table")).toHaveAccessibleName(
      "库房近 7 天入库登记",
    );
  });

  it("shows the recent-inbound failure state inside the table", () => {
    renderView({ recentInboundError: "近期入库记录加载失败" });

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("近期入库记录加载失败");
    expect(alert.closest("table")).toHaveAccessibleName("库房近 7 天入库登记");
  });
});

function renderView(overrides: Partial<ManualInboundViewProps> = {}) {
  const props: ManualInboundViewProps = {
    items: [],
    categories: [],
    suppliers: [],
    recentInboundGroups: [],
    recentInboundLoading: false,
    recentInboundError: "",
    onRefreshRecentInbounds: vi.fn().mockResolvedValue(undefined),
    onSubmit: vi.fn().mockResolvedValue(true),
    onUpdate: vi.fn().mockResolvedValue(true),
    onLoadHistory: vi.fn().mockResolvedValue([]),
    onDownloadTemplate: vi.fn().mockResolvedValue(undefined),
    onPreviewImport: vi.fn().mockResolvedValue(null),
    onCommitImportSheet: vi.fn().mockResolvedValue(null),
    busy: false,
    ...overrides,
  };
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ManualInboundView {...props} />
    </QueryClientProvider>,
  );
}

function recentManualGroup(): DepartmentRecentInboundGroup {
  return {
    id: "manual:101",
    kind: "manual" as const,
    registeredAt: "2026-08-04 10:30:00",
    operatorName: "库房甲",
    batchId: null,
    originalFilename: null,
    sheetName: null,
    rowCount: 1,
    totalQuantity: 2,
    totalAmount: 25,
    records: [
      {
        id: 101,
        itemId: 201,
        registeredAt: "2026-08-04 10:30:00",
        operatorName: "库房甲",
        purchasedAt: "2026-08-01 00:00:00",
        category: "电器类",
        itemName: "手工商品",
        sku: "YHWR3*2.5+1*8.0mm",
        unit: "件",
        requiresRecycling: true,
        quantity: 2,
        unitPrice: 12.5,
        amount: 25,
        sourceQuantity: null,
        sourceUnitPrice: null,
        sourceAmount: null,
        supplierName: "手工供应商",
        notes: "核对备注",
        sourceRowNumber: null,
        canEdit: true,
        editBlockedReason: null,
        usageStatus: "unused" as const,
      },
    ],
  };
}

function recentExcelGroup(): DepartmentRecentInboundGroup {
  return {
    id: "excel:9",
    kind: "excel" as const,
    registeredAt: "2026-08-04 09:00:00",
    operatorName: "库房乙",
    batchId: 9,
    originalFilename: "采购导入.xlsx",
    sheetName: "八月采购",
    rowCount: 1,
    totalQuantity: 3,
    totalAmount: 30,
    records: [
      {
        id: 102,
        itemId: 202,
        registeredAt: "2026-08-04 09:00:00",
        operatorName: "库房乙",
        purchasedAt: "2026-08-02 00:00:00",
        category: "五金类",
        itemName: "批量商品",
        sku: "E-01",
        unit: "个",
        requiresRecycling: false,
        quantity: 3,
        unitPrice: 5.125,
        amount: 15.375,
        sourceQuantity: "3.000",
        sourceUnitPrice: "5.125",
        sourceAmount: "15.375",
        supplierName: "批量供应商",
        notes: "",
        sourceRowNumber: 2,
        canEdit: true,
        editBlockedReason: null,
        usageStatus: "unused" as const,
      },
    ],
  };
}
