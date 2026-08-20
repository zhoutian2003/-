// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProductOutboundView } from "./App";
import { api } from "./api";
import type { InventoryRow, ProductOutboundDraft } from "./types";

type ViewProps = ComponentProps<typeof ProductOutboundView>;

const inventory: InventoryRow[] = [
  {
    id: 1,
    departmentId: 1,
    departmentName: "仓库",
    name: "钢板",
    sku: "GB-001",
    category: "原材料",
    unit: "件",
    minStock: 0,
    requiresRecycling: false,
    notes: "",
    stock: 20,
    reservedStock: 0,
    availableStock: 20,
    inboundAveragePrice: 10,
    lowStock: 0,
  },
];

const draft: ProductOutboundDraft = {
  id: 7,
  productName: "测试成品",
  projectName: "测试项目",
  sourceDepartmentId: 1,
  sourceDepartmentName: "仓库",
  finishedQuantity: 1,
  notes: "待确认",
  outboundAt: "2026-07-12",
  status: "pending",
  confirmedProductOutboundId: null,
  createdByUserId: 1,
  createdAt: "2026-07-12T09:00:00.000Z",
  updatedAt: "2026-07-12T09:00:00.000Z",
  confirmedAt: null,
  cancelledAt: null,
  components: [
    {
      id: 70,
      draftId: 7,
      itemId: 1,
      quantity: 2,
      itemName: "钢板",
      sku: "GB-001",
      category: "原材料",
      unit: "件",
    },
  ],
};

describe("ProductOutboundView pending draft workflow", () => {
  beforeEach(() => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("keeps non-paginated empty states spacious", () => {
    const { container } = renderView({ drafts: [], productOutbounds: [] });

    const emptyCells = Array.from(
      container.querySelectorAll<HTMLTableCellElement>(".emptyCell"),
    );
    expect(emptyCells).toHaveLength(2);
    expect(
      emptyCells.filter((cell) => cell.classList.contains("emptyCellCompact")),
    ).toHaveLength(1);
    expect(
      emptyCells.filter((cell) => !cell.classList.contains("emptyCellCompact")),
    ).toHaveLength(1);
  });

  it("creates a new pending draft from a new form", async () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    const onUpdate = vi.fn().mockResolvedValue(true);
    renderView({ onSubmit, onUpdate });

    fillNewForm();
    fireEvent.click(screen.getByTestId("product-outbound-submit"));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it("preserves a three-decimal component quantity", async () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    renderView({ onSubmit });

    fillNewForm();
    const quantityInput = screen.getByTestId(
      "product-outbound-component-quantity-0",
    );
    expect(quantityInput).toHaveAttribute("min", "0.001");
    expect(quantityInput).toHaveAttribute("step", "0.001");
    fireEvent.change(quantityInput, { target: { value: "0.375" } });
    fireEvent.click(screen.getByTestId("product-outbound-submit"));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          finishedQuantity: 1,
          components: [{ itemId: 1, quantity: 0.375 }],
        }),
      ),
    );
  });

  it("searches available inventory by model specification", async () => {
    const alternateItem: InventoryRow = {
      ...inventory[0],
      id: 2,
      name: "螺栓",
      sku: "LS-ABC",
    };
    const onSubmit = vi.fn().mockResolvedValue(true);
    renderView({ inventory: [...inventory, alternateItem], onSubmit });

    fireEvent.change(screen.getByTestId("product-outbound-product-name"), {
      target: { value: "测试成品" },
    });
    fireEvent.change(screen.getByTestId("product-outbound-project-name"), {
      target: { value: "测试项目" },
    });
    const itemSearch =
      screen.getByPlaceholderText("输入商品名称或型号规格搜索");
    fireEvent.change(itemSearch, { target: { value: "ls-a" } });

    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(screen.getByRole("option")).toHaveTextContent(
      "螺栓 / LS-ABC / 件，库存 20",
    );
    fireEvent.mouseDown(screen.getByRole("option"));
    expect(itemSearch).toHaveValue("螺栓 / LS-ABC / 件，库存 20");

    fireEvent.click(screen.getByTestId("product-outbound-submit"));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          components: [{ itemId: 2, quantity: 1 }],
        }),
      ),
    );
  });

  it("updates the selected pending draft instead of creating a new one", async () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    const onUpdate = vi.fn().mockResolvedValue(true);
    renderView({ drafts: [draft], onSubmit, onUpdate });

    fireEvent.click(screen.getByTestId("product-outbound-edit-7"));
    expect(screen.getByTestId("product-outbound-edit-7")).toHaveTextContent(
      "取消修改",
    );
    expect(screen.getByTestId("product-outbound-submit")).toHaveTextContent(
      "保存修改",
    );
    fireEvent.submit(screen.getByTestId("product-outbound-form"));

    await waitFor(() =>
      expect(onUpdate).toHaveBeenCalledWith(7, expect.anything()),
    );
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("cancels editing and restores the complete form snapshot", () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    const onUpdate = vi.fn().mockResolvedValue(true);
    const onConfirm = vi.fn().mockResolvedValue(true);
    const onCancel = vi.fn().mockResolvedValue(true);
    const alternateItem: InventoryRow = {
      ...inventory[0],
      id: 2,
      name: "螺栓",
      sku: "LS-002",
    };
    renderView({
      inventory: [...inventory, alternateItem],
      drafts: [draft],
      onSubmit,
      onUpdate,
      onConfirm,
      onCancel,
    });

    fireEvent.change(screen.getByTestId("product-outbound-product-name"), {
      target: { value: "未保存成品" },
    });
    fireEvent.change(screen.getByTestId("product-outbound-project-name"), {
      target: { value: "未保存项目" },
    });
    fireEvent.change(screen.getByTestId("product-outbound-finished-quantity"), {
      target: { value: "3" },
    });
    fireEvent.change(screen.getByTestId("product-outbound-date"), {
      target: { value: "2026-07-20" },
    });
    fireEvent.change(screen.getByTestId("product-outbound-notes"), {
      target: { value: "未保存备注" },
    });
    const itemSearch =
      screen.getByPlaceholderText("输入商品名称或型号规格搜索");
    fireEvent.change(itemSearch, { target: { value: "螺栓" } });
    fireEvent.mouseDown(screen.getByRole("option"));
    fireEvent.change(
      screen.getByTestId("product-outbound-component-quantity-0"),
      { target: { value: "6" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "+" }));
    const secondItemSearch =
      screen.getAllByPlaceholderText("输入商品名称或型号规格搜索")[1];
    fireEvent.change(secondItemSearch, { target: { value: "钢板" } });
    fireEvent.mouseDown(screen.getByRole("option"));
    fireEvent.change(
      screen.getByTestId("product-outbound-component-quantity-1"),
      { target: { value: "4" } },
    );

    const editButton = screen.getByTestId("product-outbound-edit-7");
    fireEvent.click(editButton);
    expect(editButton).toHaveTextContent("取消修改");
    expect(screen.getByTestId("product-outbound-product-name")).toHaveValue(
      draft.productName,
    );

    fireEvent.click(editButton);

    expect(editButton).toHaveTextContent("修改");
    expect(screen.getByTestId("product-outbound-submit")).toHaveTextContent(
      "保存待制作",
    );
    expect(screen.getByTestId("product-outbound-product-name")).toHaveValue(
      "未保存成品",
    );
    expect(screen.getByTestId("product-outbound-project-name")).toHaveValue(
      "未保存项目",
    );
    expect(
      screen.getByTestId("product-outbound-finished-quantity"),
    ).toHaveValue(3);
    expect(screen.getByTestId("product-outbound-date")).toHaveValue(
      "2026-07-20",
    );
    expect(screen.getByTestId("product-outbound-notes")).toHaveValue(
      "未保存备注",
    );
    expect(
      screen.getAllByPlaceholderText("输入商品名称或型号规格搜索"),
    ).toHaveLength(2);
    expect(itemSearch).toHaveValue("螺栓 / LS-002 / 件，库存 20");
    expect(
      screen.getAllByPlaceholderText("输入商品名称或型号规格搜索")[1],
    ).toHaveValue("钢板 / GB-001 / 件，库存 20");
    expect(
      screen.getByTestId("product-outbound-component-quantity-0"),
    ).toHaveValue(6);
    expect(
      screen.getByTestId("product-outbound-component-quantity-1"),
    ).toHaveValue(4);
    expect(window.confirm).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onUpdate).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("disables editing other drafts until the current edit is cancelled", () => {
    const secondDraft: ProductOutboundDraft = {
      ...draft,
      id: 8,
      productName: "另一成品",
      components: draft.components.map((component) => ({
        ...component,
        id: 80,
        draftId: 8,
      })),
    };
    renderView({ drafts: [draft, secondDraft] });

    const firstEditButton = screen.getByTestId("product-outbound-edit-7");
    const secondEditButton = screen.getByTestId("product-outbound-edit-8");
    fireEvent.click(firstEditButton);

    expect(firstEditButton).toHaveTextContent("取消修改");
    expect(firstEditButton).toBeEnabled();
    expect(secondEditButton).toBeDisabled();

    fireEvent.click(firstEditButton);

    expect(firstEditButton).toHaveTextContent("修改");
    expect(secondEditButton).toBeEnabled();
  });

  it("clears edit state after confirmation succeeds so the next form creates a draft", async () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    const onUpdate = vi.fn().mockResolvedValue(true);
    const onConfirm = vi.fn().mockResolvedValue(true);
    renderView({ drafts: [draft], onSubmit, onUpdate, onConfirm });

    fireEvent.click(screen.getByTestId("product-outbound-edit-7"));
    fireEvent.click(screen.getByTestId("product-outbound-confirm-7"));

    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(7));
    await waitFor(() =>
      expect(screen.getByTestId("product-outbound-submit")).toHaveTextContent(
        "保存待制作",
      ),
    );

    fillNewForm();
    fireEvent.click(screen.getByTestId("product-outbound-submit"));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it("keeps edit state when confirmation fails", async () => {
    const onUpdate = vi.fn().mockResolvedValue(true);
    const onConfirm = vi.fn().mockResolvedValue(false);
    renderView({ drafts: [draft], onUpdate, onConfirm });

    fireEvent.click(screen.getByTestId("product-outbound-edit-7"));
    fireEvent.click(screen.getByTestId("product-outbound-confirm-7"));

    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(7));
    expect(screen.getByTestId("product-outbound-submit")).toHaveTextContent(
      "保存修改",
    );
    fireEvent.submit(screen.getByTestId("product-outbound-form"));
    await waitFor(() =>
      expect(onUpdate).toHaveBeenCalledWith(7, expect.anything()),
    );
  });

  it("clears edit state when the edited draft disappears from the pending list", async () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    const onUpdate = vi.fn().mockResolvedValue(true);
    const view = renderView({ drafts: [draft], onSubmit, onUpdate });

    fireEvent.click(screen.getByTestId("product-outbound-edit-7"));
    view.rerender(
      <ProductOutboundView
        {...defaultProps({ drafts: [], onSubmit, onUpdate })}
      />,
    );

    await waitFor(() =>
      expect(screen.getByTestId("product-outbound-submit")).toHaveTextContent(
        "保存待制作",
      ),
    );
    fillNewForm();
    fireEvent.click(screen.getByTestId("product-outbound-submit"));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it("shows an error when an authenticated export fails", async () => {
    const downloadExport = vi
      .spyOn(api, "downloadExport")
      .mockRejectedValue(new Error("请先登录"));
    renderView({
      drafts: [],
      canCreate: false,
      canManageHistory: true,
    });

    fireEvent.click(screen.getByRole("button", { name: "导出" }));

    await waitFor(() =>
      expect(screen.getByText("请先登录")).toBeInTheDocument(),
    );
    expect(downloadExport).toHaveBeenCalledWith(
      "/api/export/product-outbounds.xlsx",
    );
  });
});

function defaultProps(overrides: Partial<ViewProps> = {}): ViewProps {
  return {
    inventory,
    productOutbounds: [],
    drafts: [draft],
    canCreate: true,
    canManageHistory: false,
    onSubmit: vi.fn().mockResolvedValue(true),
    onUpdate: vi.fn().mockResolvedValue(true),
    onConfirm: vi.fn().mockResolvedValue(true),
    onCancel: vi.fn().mockResolvedValue(true),
    busy: false,
    ...overrides,
  };
}

function renderView(overrides: Partial<ViewProps> = {}) {
  return render(<ProductOutboundView {...defaultProps(overrides)} />);
}

function fillNewForm() {
  fireEvent.change(screen.getByTestId("product-outbound-product-name"), {
    target: { value: "新成品" },
  });
  fireEvent.change(screen.getByTestId("product-outbound-project-name"), {
    target: { value: "新项目" },
  });
  const itemSearch = screen.getByPlaceholderText("输入商品名称或型号规格搜索");
  fireEvent.change(itemSearch, { target: { value: "钢板" } });
  fireEvent.mouseDown(screen.getByRole("option"));
}
