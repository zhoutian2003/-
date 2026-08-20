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
import { afterEach, describe, expect, it, vi } from "vitest";
import { OutboundPage } from "./App";
import type {
  CurrentUser,
  Department,
  DepartmentRecentOutboundRecord,
  InventoryRow,
} from "./types";

type ViewProps = ComponentProps<typeof OutboundPage>;

const inventory: InventoryRow[] = [
  {
    id: 1,
    departmentId: 1,
    departmentName: "仓库",
    name: "安全帽",
    sku: "AQM-001",
    category: "劳保用品",
    unit: "顶",
    minStock: 0,
    requiresRecycling: true,
    notes: "",
    stock: 8,
    reservedStock: 0,
    availableStock: 8,
    inboundAveragePrice: 20,
    lowStock: 0,
  },
];

const batchInventory: InventoryRow[] = [
  ...inventory,
  {
    ...inventory[0],
    id: 2,
    name: "防护手套",
    sku: "FHT-002",
    unit: "双",
    requiresRecycling: false,
    stock: 12,
    availableStock: 12,
  },
];

const departments: Department[] = [
  { id: 1, code: "WH", name: "仓库", isWarehouse: true },
  { id: 2, code: "ELEC", name: "电工组", isWarehouse: false },
];

const currentUser: CurrentUser = {
  id: 10,
  username: "keeper",
  displayName: "库管员",
  role: "staff",
  departmentId: 1,
  departmentName: "仓库",
};

const recentOutbounds: DepartmentRecentOutboundRecord[] = [
  {
    id: 91,
    registeredAt: "2026-08-11 10:00:00",
    createdAt: "2026-08-02 00:00:00",
    departmentName: "仓库",
    category: "劳保用品",
    itemName: "安全帽",
    sku: "AQM-001",
    unit: "顶",
    movementType: "outbound",
    flowType: "consume",
    quantityDelta: -1.25,
    reason: "张三",
    notes: "现场领用",
    operatorName: "库管员",
  },
];

describe("OutboundView confirmation", () => {
  afterEach(cleanup);

  it("shows the complete selected inventory label and bold recycling reminder", () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    renderView({ onSubmit });

    selectInventory();
    expect(screen.getByLabelText("商品")).toHaveValue(
      "安全帽 / AQM-001 / 顶，库存 8",
    );
    fireEvent.change(screen.getByLabelText("使用人"), {
      target: { value: "张三" },
    });
    fireEvent.click(screen.getByRole("button", { name: "登记出库" }));

    const dialog = screen.getByRole("dialog", { name: "确认商品出库" });
    const reminder = within(dialog).getByText("提示：该商品需要回收");
    expect(reminder.tagName).toBe("STRONG");
    expect(reminder).toHaveClass("outboundRecyclingReminder");
    expect(dialog).not.toHaveTextContent(/[?？]/);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("submits only after confirmation and resets the form on success", async () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    renderView({ onSubmit });

    selectInventory();
    fireEvent.change(screen.getByLabelText("使用人"), {
      target: { value: "张三" },
    });
    fireEvent.click(screen.getByRole("button", { name: "登记出库" }));
    fireEvent.click(screen.getByRole("button", { name: "确认出库" }));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          itemId: 1,
          quantity: 1,
          mode: "consume",
          usagePersonName: "张三",
        }),
      ),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "确认商品出库" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByLabelText("商品")).toHaveValue("");
  });

  it("submits a three-decimal quantity without rounding it to an integer", async () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    renderView({ onSubmit });

    selectInventory();
    const quantityInput = screen.getByLabelText("数量");
    expect(quantityInput).toHaveAttribute("min", "0.001");
    expect(quantityInput).toHaveAttribute("step", "0.001");
    fireEvent.change(quantityInput, { target: { value: "1.125" } });
    fireEvent.change(screen.getByLabelText("使用人"), {
      target: { value: "张三" },
    });
    fireEvent.click(screen.getByRole("button", { name: "登记出库" }));

    const dialog = screen.getByRole("dialog", { name: "确认商品出库" });
    expect(dialog).toHaveTextContent("本次出库 1.125 / 顶");
    expect(dialog).toHaveTextContent("出库后剩余 6.875 / 顶");
    fireEvent.click(within(dialog).getByRole("button", { name: "确认出库" }));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ itemId: 1, quantity: 1.125 }),
      ),
    );
  });

  it("cancels without submitting and keeps the form values", () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    renderView({ onSubmit });

    selectInventory();
    fireEvent.change(screen.getByLabelText("使用人"), {
      target: { value: "李四" },
    });
    fireEvent.click(screen.getByRole("button", { name: "登记出库" }));
    fireEvent.click(screen.getByRole("button", { name: "取消" }));

    expect(
      screen.queryByRole("dialog", { name: "确认商品出库" }),
    ).not.toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByLabelText("商品")).toHaveValue(
      "安全帽 / AQM-001 / 顶，库存 8",
    );
    expect(screen.getByLabelText("使用人")).toHaveValue("李四");
  });

  it("does not show the recycling reminder for transfers", () => {
    renderView();

    selectInventory();
    fireEvent.change(screen.getByLabelText("方式"), {
      target: { value: "transfer" },
    });
    fireEvent.change(screen.getByLabelText("接收部门"), {
      target: { value: "2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "登记出库" }));

    const dialog = screen.getByRole("dialog", { name: "确认商品出库" });
    expect(
      within(dialog).queryByText("提示：该商品需要回收"),
    ).not.toBeInTheDocument();
    expect(dialog).not.toHaveTextContent(/[?？]/);
  });

  it("does not show the recycling reminder for directly used non-recyclable items", () => {
    renderView({
      inventory: [{ ...inventory[0], requiresRecycling: false }],
    });

    selectInventory();
    fireEvent.change(screen.getByLabelText("使用人"), {
      target: { value: "赵六" },
    });
    fireEvent.click(screen.getByRole("button", { name: "登记出库" }));

    const dialog = screen.getByRole("dialog", { name: "确认商品出库" });
    expect(
      within(dialog).queryByText("提示：该商品需要回收"),
    ).not.toBeInTheDocument();
  });

  it("closes after a failed submission and preserves the form", async () => {
    const onSubmit = vi.fn().mockResolvedValue(false);
    renderView({ onSubmit });

    selectInventory();
    fireEvent.change(screen.getByLabelText("使用人"), {
      target: { value: "王五" },
    });
    fireEvent.click(screen.getByRole("button", { name: "登记出库" }));
    fireEvent.click(screen.getByRole("button", { name: "确认出库" }));

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "确认商品出库" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByLabelText("商品")).toHaveValue(
      "安全帽 / AQM-001 / 顶，库存 8",
    );
    expect(screen.getByLabelText("使用人")).toHaveValue("王五");
  });

  it("keeps single outbound as the default tab under the renamed page", () => {
    renderView();

    expect(
      screen.getByRole("heading", { name: "商品出库 / 部门调拨" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "单件出库" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByLabelText("商品")).toBeInTheDocument();
  });

  it("shows the warehouse recent outbound table without any cost column", async () => {
    const onRefreshRecentOutbounds = vi.fn().mockResolvedValue(undefined);
    renderView({ recentOutbounds, onRefreshRecentOutbounds });

    const table = screen.getByRole("table", {
      name: "库房近 7 天出库登记",
    });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual([
      "日期",
      "部门",
      "品种类别",
      "商品",
      "类型",
      "业务",
      "数量",
      "操作人",
      "备注列/使用人",
    ]);
    expect(within(table).queryByText("成本流转")).toBeNull();
    const row = within(table).getByRole("row", {
      name: /安全帽 \/ AQM-001 \/ 顶/,
    });
    expect(row).toHaveTextContent("2026-08-02");
    expect(row).toHaveTextContent("直接使用");
    expect(row).toHaveTextContent("-1.25");
    expect(row).toHaveTextContent("张三 / 现场领用");

    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await waitFor(() =>
      expect(onRefreshRecentOutbounds).toHaveBeenCalledOnce(),
    );
  });

  it("filters and paginates recent outbound rows with the shared movement controls", () => {
    const records = Array.from({ length: 11 }, (_, index) => ({
      ...recentOutbounds[0],
      id: index + 1,
      itemName: `近期出库商品 ${index + 1}`,
      category: index === 10 ? "五金" : "劳保用品",
    }));
    renderView({ recentOutbounds: records });

    expect(screen.getByText(/近期出库商品 1 \/ AQM-001/)).toBeInTheDocument();
    expect(screen.queryByText(/近期出库商品 11 \/ AQM-001/)).toBeNull();
    expect(screen.getByText(/共 11 条，每页 10 行/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    expect(screen.getByText(/近期出库商品 11 \/ AQM-001/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "品种类别" }));
    fireEvent.click(screen.getByLabelText("五金"));
    expect(screen.getByText(/近期出库商品 11 \/ AQM-001/)).toBeInTheDocument();
    expect(screen.queryByText(/近期出库商品 1 \/ AQM-001/)).toBeNull();
  });

  it("keeps the recent outbound panel exclusive to warehouse staff", () => {
    renderView({
      recentOutbounds,
      currentUser: {
        ...currentUser,
        departmentId: 2,
        departmentName: "电工组",
      },
    });

    expect(
      screen.queryByRole("table", { name: "库房近 7 天出库登记" }),
    ).toBeNull();
  });

  it("shows recent outbound loading, empty, and error states inside the table", () => {
    const { rerender } = render(
      <OutboundPage {...defaultProps({ recentOutboundsLoading: true })} />,
    );
    expect(screen.getByText("正在加载近期出库记录…")).toBeInTheDocument();

    rerender(<OutboundPage {...defaultProps()} />);
    expect(screen.getByText("近 7 天暂无出库登记")).toBeInTheDocument();

    rerender(
      <OutboundPage
        {...defaultProps({ recentOutboundsError: "近期出库记录加载失败" })}
      />,
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("近期出库记录加载失败");
    expect(alert.closest("table")).toHaveAccessibleName("库房近 7 天出库登记");
  });

  it("selects searched items and submits one shared transfer atomically", async () => {
    const onBatchSubmit = vi.fn().mockResolvedValue(true);
    renderView({ inventory: batchInventory, onBatchSubmit });

    fireEvent.click(screen.getByRole("tab", { name: "批量出库" }));
    const search = screen.getByLabelText("搜索商品");
    fireEvent.change(search, { target: { value: "AQM" } });
    expect(screen.queryByText("防护手套")).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("选择商品：安全帽"));
    fireEvent.change(search, { target: { value: "FHT" } });
    fireEvent.click(screen.getByLabelText("选择商品：防护手套"));
    fireEvent.change(search, { target: { value: "" } });

    fireEvent.change(screen.getByLabelText("出库数量：安全帽"), {
      target: { value: "1.25" },
    });
    fireEvent.change(screen.getByLabelText("出库数量：防护手套"), {
      target: { value: "2.5" },
    });
    fireEvent.change(screen.getByLabelText("方式"), {
      target: { value: "transfer" },
    });
    fireEvent.change(screen.getByLabelText("接收部门"), {
      target: { value: "2" },
    });
    fireEvent.change(screen.getByLabelText("出库日期"), {
      target: { value: "2026-08-01" },
    });
    fireEvent.change(screen.getByLabelText("备注"), {
      target: { value: "批量调拨" },
    });
    fireEvent.click(screen.getByRole("button", { name: "登记批量出库（2）" }));

    const dialog = screen.getByRole("dialog", { name: "确认批量出库" });
    expect(dialog).toHaveTextContent("本批次共 2 项商品；调拨给电工组");
    expect(dialog).toHaveTextContent("安全帽 / AQM-001：1.25 / 顶");
    expect(dialog).toHaveTextContent("防护手套 / FHT-002：2.5 / 双");
    expect(dialog).not.toHaveTextContent("需要回收的商品");
    fireEvent.click(within(dialog).getByRole("button", { name: "确认出库" }));

    await waitFor(() =>
      expect(onBatchSubmit).toHaveBeenCalledWith({
        items: [
          { itemId: 1, quantity: 1.25 },
          { itemId: 2, quantity: 2.5 },
        ],
        mode: "transfer",
        toDepartmentId: 2,
        usagePersonName: undefined,
        outboundAt: "2026-08-01",
        notes: "批量调拨",
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "确认批量出库" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByText("已选择 0 项商品")).toBeInTheDocument();
  });

  it("shows the batch recycling warning and preserves input after failure", async () => {
    const onBatchSubmit = vi.fn().mockResolvedValue(false);
    renderView({ inventory: batchInventory, onBatchSubmit });

    fireEvent.click(screen.getByRole("tab", { name: "批量出库" }));
    fireEvent.click(screen.getByLabelText("选择商品：安全帽"));
    fireEvent.change(screen.getByLabelText("使用人"), {
      target: { value: "王五" },
    });
    fireEvent.click(screen.getByRole("button", { name: "登记批量出库（1）" }));

    const dialog = screen.getByRole("dialog", { name: "确认批量出库" });
    expect(dialog).toHaveTextContent("提示：本批次包含 1 项需要回收的商品");
    fireEvent.click(within(dialog).getByRole("button", { name: "确认出库" }));

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "确认批量出库" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByLabelText("选择商品：安全帽")).toBeChecked();
    expect(screen.getByLabelText("使用人")).toHaveValue("王五");
  });
});

function defaultProps(overrides: Partial<ViewProps> = {}): ViewProps {
  return {
    inventory,
    departments,
    currentUser,
    recentOutbounds: [],
    recentOutboundsLoading: false,
    recentOutboundsError: "",
    onRefreshRecentOutbounds: vi.fn().mockResolvedValue(undefined),
    onSubmit: vi.fn().mockResolvedValue(true),
    onBatchSubmit: vi.fn().mockResolvedValue(true),
    busy: false,
    ...overrides,
  };
}

function renderView(overrides: Partial<ViewProps> = {}) {
  return render(<OutboundPage {...defaultProps(overrides)} />);
}

function selectInventory() {
  const itemSearch = screen.getByLabelText("商品");
  fireEvent.change(itemSearch, { target: { value: "安全帽" } });
  fireEvent.mouseDown(within(screen.getByRole("listbox")).getByRole("option"));
}
