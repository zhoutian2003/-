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
import { api } from "./api";
import { RawMaterialsView } from "./RawMaterialsView";
import type {
  RawMaterialReceipt,
  RawMaterialReceiptInput,
} from "../shared/contracts";

vi.mock("./api", () => ({
  api: {
    rawMaterialReceipts: vi.fn(),
    rawMaterialReceiptHistory: vi.fn(),
    rawMaterialReceiptExportUrl: vi.fn(() => "/api/export/raw-materials.xlsx"),
    downloadExport: vi.fn(),
  },
}));

const mockedApi = vi.mocked(api);

beforeEach(() => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  mockedApi.rawMaterialReceipts.mockResolvedValue([receipt()]);
  mockedApi.rawMaterialReceiptHistory.mockResolvedValue([
    {
      id: 1,
      receiptId: 8,
      action: "create",
      before: null,
      after: receipt(),
      changedByName: "库房",
      changedAt: "2026-07-17 09:00:00",
    },
  ]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("RawMaterialsView", () => {
  it("shows one vehicle row and expands its weight groups and specification lines", async () => {
    renderView({ canEdit: false, canViewHistory: true });

    expect(await screen.findByText("渝A12345")).toBeInTheDocument();
    expect(screen.getByText("2 组")).toBeInTheDocument();
    expect(screen.getByText("3 条")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "展开" }));
    expect(screen.getByText("计重组 1：Q235钢板")).toBeInTheDocument();
    expect(screen.getByText("10mm")).toBeInTheDocument();
    expect(screen.getByText("12mm")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "查看" }));
    expect(
      await screen.findByRole("heading", { name: "原材料入库详情" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("首次创建原材料入库记录。"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "保存修改" }),
    ).not.toBeInTheDocument();
  });

  it("creates multiple specification lines and multiple weight groups", async () => {
    const onCreate = vi.fn().mockResolvedValue(true);
    renderView({ canEdit: true, canViewHistory: false, onCreate });

    fireEvent.change(screen.getByLabelText("车牌号"), {
      target: { value: "渝B54321" },
    });
    fillFirstGroup({
      name: "圆钢",
      supplier: "供应商乙",
      documentWeight: "2.500",
      unitPrice: "4000",
      weighbridgeWeight: "2.480",
      specification: "Φ50",
      unit: "根",
      quantity: "6",
    });
    fireEvent.click(screen.getByRole("button", { name: "新增规格" }));
    const specifications = screen.getAllByLabelText("型号规格");
    fireEvent.change(specifications[1], { target: { value: "Φ60" } });
    const units = screen.getAllByLabelText("单位");
    fireEvent.change(units[1], { target: { value: "根" } });
    const quantities = screen.getAllByLabelText("数量");
    fireEvent.change(quantities[1], { target: { value: "3" } });

    fireEvent.click(screen.getByRole("button", { name: "新增计重组" }));
    const names = screen.getAllByLabelText("名称");
    fireEvent.change(names[1], { target: { value: "铜板" } });
    const suppliers = screen.getAllByLabelText("供货单位");
    fireEvent.change(suppliers[1], { target: { value: "供应商丙" } });
    const documentWeights = screen.getAllByLabelText("开单重量（吨）");
    fireEvent.change(documentWeights[1], { target: { value: "1.000" } });
    const weighbridgeWeights = screen.getAllByLabelText("过磅重量（吨）");
    fireEvent.change(weighbridgeWeights[1], { target: { value: "0.990" } });
    const unitPrices = screen.getAllByLabelText("单价（元/吨）");
    fireEvent.change(unitPrices[1], { target: { value: "5000" } });
    fireEvent.change(screen.getAllByLabelText("型号规格")[2], {
      target: { value: "5mm" },
    });
    fireEvent.change(screen.getAllByLabelText("单位")[2], {
      target: { value: "张" },
    });

    expect(screen.getByLabelText("开单重量合计（吨）")).toHaveValue("3.500");
    expect(screen.getByLabelText("过磅重量合计（吨）")).toHaveValue("3.470");
    expect(screen.getAllByLabelText("金额")[0]).toHaveValue("10000.00");
    expect(screen.getAllByLabelText("金额")[1]).toHaveValue("5000.00");
    expect(screen.getByLabelText("金额合计")).toHaveValue("15000.00");
    expect(screen.getAllByLabelText("单价（元/吨）")[0]).toBeRequired();
    fireEvent.click(screen.getByRole("button", { name: "登记原材料" }));

    expect(window.confirm).toHaveBeenCalledWith(
      expect.stringContaining(
        "确认登记原材料入库：车牌号 渝B54321，2 个计重组、3 条规格",
      ),
    );
    await waitFor(() =>
      expect(onCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          vehicleNumber: "渝B54321",
          groups: [
            expect.objectContaining({
              name: "圆钢",
              unitPrice: 4000,
              lines: [
                expect.objectContaining({ specification: "Φ50", quantity: 6 }),
                expect.objectContaining({ specification: "Φ60", quantity: 3 }),
              ],
            }),
            expect.objectContaining({
              name: "铜板",
              unitPrice: 5000,
              weighbridgeWeight: "0.990",
            }),
          ],
        }),
      ),
    );
  });

  it("preserves six-decimal input strings in previews and submitted payloads", async () => {
    const onCreate = vi.fn().mockResolvedValue(true);
    renderView({ canEdit: true, canViewHistory: false, onCreate });

    fireEvent.change(screen.getByLabelText("车牌号"), {
      target: { value: "渝C12345" },
    });
    fillFirstGroup({
      name: "高精度钢板",
      supplier: "高精度供应商",
      documentWeight: "1.230000",
      unitPrice: "4000",
      weighbridgeWeight: "1.230456",
      specification: "10mm",
      unit: "张",
      quantity: "1",
    });

    expect(screen.getByLabelText("开单重量合计（吨）")).toHaveValue("1.230000");
    expect(screen.getByLabelText("过磅重量合计（吨）")).toHaveValue("1.230456");
    expect(screen.getByLabelText("下差合计（吨）")).toHaveValue("0.000456");

    fireEvent.click(screen.getByRole("button", { name: "登记原材料" }));
    await waitFor(() =>
      expect(onCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          groups: [
            expect.objectContaining({
              documentWeight: "1.230000",
              weighbridgeWeight: "1.230456",
            }),
          ],
        }),
      ),
    );
  });

  it("blocks weights with more than six decimal places before submission", () => {
    const onCreate = vi.fn().mockResolvedValue(true);
    renderView({ canEdit: true, canViewHistory: false, onCreate });

    fireEvent.change(screen.getByLabelText("车牌号"), {
      target: { value: "渝C12346" },
    });
    fillFirstGroup({
      name: "超精度钢板",
      supplier: "高精度供应商",
      documentWeight: "1.2300000",
      unitPrice: "4000",
      weighbridgeWeight: "1.230456",
      specification: "10mm",
      unit: "张",
      quantity: "1",
    });

    fireEvent.click(screen.getByRole("button", { name: "登记原材料" }));
    expect(
      screen.getByText(
        "第 1 个计重组的开单重量必须为大于 0 且最多 6 位小数的数字",
      ),
    ).toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("uses stored scales in the list and edit form", async () => {
    mockedApi.rawMaterialReceipts.mockResolvedValue([
      receipt({
        documentWeight: 1.23,
        documentWeightScale: 6,
        weighbridgeWeight: 1.230456,
        weighbridgeWeightScale: 6,
        weightDifference: 0.000456,
        weightDifferenceScale: 6,
        groups: [
          group({
            documentWeight: 1.23,
            documentWeightScale: 6,
            weighbridgeWeight: 1.230456,
            weighbridgeWeightScale: 6,
            weightDifference: 0.000456,
            weightDifferenceScale: 6,
          }),
        ],
      }),
    ]);
    renderView({ canEdit: true, canViewHistory: false });

    expect(await screen.findByText("1.230000")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "编辑" }));
    expect(screen.getAllByLabelText("开单重量（吨）")[1]).toHaveValue(
      "1.230000",
    );
    expect(screen.getAllByLabelText("过磅重量（吨）")[1]).toHaveValue(
      "1.230456",
    );
  });

  it("does not create a receipt when registration confirmation is cancelled", () => {
    const onCreate = vi.fn().mockResolvedValue(true);
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    renderView({ canEdit: true, canViewHistory: false, onCreate });

    fireEvent.change(screen.getByLabelText("车牌号"), {
      target: { value: "渝C10001" },
    });
    fillFirstGroup({
      name: "钢板",
      supplier: "供应商甲",
      documentWeight: "1.000",
      unitPrice: "3500",
      weighbridgeWeight: "0.990",
      specification: "8mm",
      unit: "张",
      quantity: "2",
    });
    fireEvent.click(screen.getByRole("button", { name: "登记原材料" }));

    expect(window.confirm).toHaveBeenCalledWith(
      expect.stringContaining("确认后会立即写入库存记录"),
    );
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("builds autocomplete options from nested groups and lines", async () => {
    mockedApi.rawMaterialReceipts.mockImplementation(async (filters) =>
      filters
        ? [receipt()]
        : [
            receipt(),
            receipt({
              id: 9,
              groups: [
                group({
                  id: 21,
                  receiptId: 9,
                  name: "45号圆钢",
                  supplierName: "供应商乙",
                  lines: [
                    line({
                      id: 31,
                      groupId: 21,
                      specification: "Φ50",
                      unit: "根",
                    }),
                  ],
                }),
              ],
            }),
          ],
    );
    renderView({ canEdit: true, canViewHistory: false });

    const nameInput = screen.getByLabelText("名称");
    fireEvent.change(nameInput, { target: { value: "圆钢" } });
    expect(
      await screen.findByRole("option", { name: "45号圆钢" }),
    ).toBeInTheDocument();
  });
});

function fillFirstGroup(values: {
  name: string;
  supplier: string;
  documentWeight: string;
  unitPrice: string;
  weighbridgeWeight: string;
  specification: string;
  unit: string;
  quantity: string;
}) {
  fireEvent.change(screen.getByLabelText("名称"), {
    target: { value: values.name },
  });
  fireEvent.change(screen.getByLabelText("供货单位"), {
    target: { value: values.supplier },
  });
  fireEvent.change(screen.getByLabelText("开单重量（吨）"), {
    target: { value: values.documentWeight },
  });
  fireEvent.change(screen.getByLabelText("单价（元/吨）"), {
    target: { value: values.unitPrice },
  });
  fireEvent.change(screen.getByLabelText("过磅重量（吨）"), {
    target: { value: values.weighbridgeWeight },
  });
  fireEvent.change(screen.getByLabelText("型号规格"), {
    target: { value: values.specification },
  });
  fireEvent.change(screen.getByLabelText("单位"), {
    target: { value: values.unit },
  });
  fireEvent.change(screen.getByLabelText("数量"), {
    target: { value: values.quantity },
  });
}

function renderView({
  canEdit,
  canViewHistory,
  onCreate = async () => true,
}: {
  canEdit: boolean;
  canViewHistory: boolean;
  onCreate?: (payload: RawMaterialReceiptInput) => Promise<boolean>;
}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <RawMaterialsView
        active
        canEdit={canEdit}
        canViewHistory={canViewHistory}
        busy={false}
        onCreate={onCreate}
        onUpdate={vi.fn().mockResolvedValue(true)}
      />
    </QueryClientProvider>,
  );
}

function receipt(
  overrides: Partial<RawMaterialReceipt> = {},
): RawMaterialReceipt {
  const groups = overrides.groups ?? [
    group({
      id: 11,
      lines: [
        line({ id: 21, groupId: 11, specification: "10mm", quantity: 4 }),
        line({ id: 22, groupId: 11, specification: "12mm", quantity: 2 }),
      ],
    }),
    group({
      id: 12,
      name: "圆钢",
      supplierName: "供应商乙",
      documentWeight: 1,
      unitPrice: null,
      amount: null,
      weighbridgeWeight: 0.99,
      weightDifference: -0.01,
      lines: [line({ id: 23, groupId: 12, specification: "Φ50", unit: "根" })],
    }),
  ];
  return {
    id: 8,
    receiptDate: "2026-07-17",
    vehicleNumber: "渝A12345",
    documentWeight: 3.5,
    amount: null,
    knownAmount: 10000,
    unpricedGroupCount: 1,
    weighbridgeWeight: 3.47,
    weightDifference: -0.03,
    groups,
    createdByName: "库房",
    updatedByName: "库房",
    createdAt: "2026-07-17 09:00:00",
    updatedAt: "2026-07-17 09:00:00",
    ...overrides,
    documentWeightScale: overrides.documentWeightScale ?? 3,
    weighbridgeWeightScale: overrides.weighbridgeWeightScale ?? 3,
    weightDifferenceScale: overrides.weightDifferenceScale ?? 3,
  };
}

function group(
  overrides: Partial<RawMaterialReceipt["groups"][number]> = {},
): RawMaterialReceipt["groups"][number] {
  return {
    id: 11,
    receiptId: 8,
    position: 0,
    name: "Q235钢板",
    supplierName: "供应商甲",
    documentWeight: 2.5,
    unitPrice: 4000,
    amount: 10000,
    weighbridgeWeight: 2.48,
    weightDifference: -0.02,
    lines: [line()],
    ...overrides,
    documentWeightScale: overrides.documentWeightScale ?? 3,
    weighbridgeWeightScale: overrides.weighbridgeWeightScale ?? 3,
    weightDifferenceScale: overrides.weightDifferenceScale ?? 3,
  };
}

function line(
  overrides: Partial<
    RawMaterialReceipt["groups"][number]["lines"][number]
  > = {},
): RawMaterialReceipt["groups"][number]["lines"][number] {
  return {
    id: 21,
    groupId: 11,
    position: 0,
    specification: "10mm",
    unit: "张",
    quantity: 4,
    ...overrides,
  };
}
