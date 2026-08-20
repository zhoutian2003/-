// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  InventoryFlow,
  InventoryFlowMovement,
  InventoryRow,
} from "../shared/contracts";
import { api } from "./api";
import { InventoryView } from "./App";

vi.mock("./api", () => ({
  api: {
    inventoryFlow: vi.fn(),
  },
}));

const mockedApi = vi.mocked(api);

beforeEach(() => {
  mockedApi.inventoryFlow.mockResolvedValue(flow());
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("InventoryView inventory flow", () => {
  it("opens the boss-only cross-department flow with summaries and running stock", async () => {
    renderInventory(true);

    fireEvent.keyDown(
      screen.getByRole("row", { name: "查看跨部门电机商品库存流水" }),
      { key: "Enter" },
    );

    expect(
      await screen.findByRole("heading", { name: "商品库存流水" }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(mockedApi.inventoryFlow).toHaveBeenCalledWith(11),
    );
    expect(
      screen.getByText(
        "同一商品在不同部门的回收属性不一致，请核对下方部门设置。",
      ),
    ).toBeInTheDocument();
    expect(screen.getAllByText("电工组")).toHaveLength(2);
    expect(
      screen.getByRole("columnheader", { name: "日期" }),
    ).toBeInTheDocument();
    expect(screen.getByText("2026-07-27")).toBeInTheDocument();
    expect(screen.queryByText("2026-07-27 09:00:00")).not.toBeInTheDocument();
    expect(screen.getByText("+5")).toBeInTheDocument();
    expect(screen.queryByText("+5.00")).not.toBeInTheDocument();
    expect(screen.getAllByText("15").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("15.00")).not.toBeInTheDocument();
    expect(screen.getByText("￥500.00")).toBeInTheDocument();
  });

  it("keeps meaningful source decimals and formats decimal balances compactly", async () => {
    const data = flow();
    data.totalStock = 15.5;
    data.totalAvailableStock = 15.5;
    data.departments[0].stock = 10.25;
    data.departments[0].availableStock = 10.25;
    data.movements[0] = {
      ...data.movements[0],
      quantityDelta: 1.2345678901234567,
      sourceQuantity: "1.234567890123456789",
      companyStockAfter: 15.5,
    };
    mockedApi.inventoryFlow.mockResolvedValue(data);

    renderInventory(true);
    fireEvent.keyDown(
      screen.getByRole("row", { name: "查看跨部门电机商品库存流水" }),
      { key: "Enter" },
    );

    expect(
      await screen.findByText("+1.234567890123456789"),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/15\.5/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("10.25").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("15.50")).not.toBeInTheDocument();
  });

  it("keeps staff inventory rows non-interactive and does not request flow data", async () => {
    renderInventory(false);

    fireEvent.click(await screen.findByText("跨部门电机"));

    expect(
      screen.queryByRole("heading", { name: "商品库存流水" }),
    ).not.toBeInTheDocument();
    expect(mockedApi.inventoryFlow).not.toHaveBeenCalled();
  });

  it("keeps the empty state aligned with paginated placeholder rows", () => {
    const { container } = renderInventory(false, []);

    const emptyCell = screen.getByText("暂无数据");
    expect(emptyCell).toHaveClass("emptyCell", "emptyCellCompact");

    const tableBody = emptyCell.closest("tbody");
    expect(tableBody?.querySelectorAll("tr")).toHaveLength(10);
    expect(
      tableBody?.querySelectorAll(".inventoryPlaceholderRow"),
    ).toHaveLength(9);
    expect(container.querySelectorAll(".emptyCellCompact")).toHaveLength(1);
  });
});

function renderInventory(
  canViewFlow: boolean,
  inventory: InventoryRow[] = [inventoryRow()],
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <InventoryView
        inventory={inventory}
        selectedDepartmentId={1}
        canViewFlow={canViewFlow}
      />
    </QueryClientProvider>,
  );
}

function inventoryRow(): InventoryRow {
  return {
    id: 11,
    departmentId: 1,
    departmentName: "库房",
    category: "电器类",
    name: "跨部门电机",
    sku: "M-01",
    unit: "台",
    minStock: 1,
    requiresRecycling: true,
    notes: "",
    stock: 10,
    reservedStock: 0,
    availableStock: 10,
    inboundAveragePrice: 100,
    lowStock: 0,
  };
}

function flow(): InventoryFlow {
  return {
    item: {
      category: "电器类",
      name: "跨部门电机",
      sku: "M-01",
      unit: "台",
    },
    totalStock: 15,
    totalReservedStock: 0,
    totalAvailableStock: 15,
    recyclingStatus: "mixed",
    departments: [
      {
        itemId: 11,
        departmentId: 1,
        departmentName: "库房",
        stock: 10,
        reservedStock: 0,
        availableStock: 10,
        requiresRecycling: true,
      },
      {
        itemId: 12,
        departmentId: 2,
        departmentName: "电工组",
        stock: 5,
        reservedStock: 0,
        availableStock: 5,
        requiresRecycling: false,
      },
    ],
    movements: [movement()],
  };
}

function movement(): InventoryFlowMovement {
  return {
    id: 1,
    rowKey: "stock:1",
    itemId: 12,
    itemName: "跨部门电机",
    sku: "M-01",
    category: "电器类",
    unit: "台",
    departmentId: 2,
    departmentName: "电工组",
    relatedDepartmentId: null,
    relatedDepartmentName: null,
    movementType: "inbound",
    flowType: "manual_inbound",
    sourceType: "purchase",
    quantityDelta: 5,
    externalOrderNo: null,
    supplierName: "测试供应商",
    unitPrice: 100,
    amount: 500,
    transactionId: 1,
    businessType: "purchase",
    valueScope: "external_in",
    transactionAmountDelta: 500,
    costStatus: "valued",
    reason: "",
    notes: "首次入库",
    operatorName: "电工",
    createdAt: "2026-07-27 09:00:00",
    companyStockAfter: 15,
  };
}
