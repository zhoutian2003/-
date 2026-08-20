// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  PurchaseImportRow,
  PurchaseSheetPreview,
  PurchaseWorkbookPreview,
} from "../shared/contracts";
import { PurchaseImportView } from "./PurchaseImportView";

describe("PurchaseImportView", () => {
  beforeEach(() => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("shows every worksheet and enables only the valid independent batch", async () => {
    const onPreview = vi.fn().mockResolvedValue(workbookPreview());
    const onCommit = vi.fn().mockResolvedValue(null);
    const { container } = render(
      <PurchaseImportView
        busy={false}
        onDownloadTemplate={vi.fn().mockResolvedValue(undefined)}
        onPreview={onPreview}
        onCommit={onCommit}
      />,
    );
    expect(
      screen.getByText(
        "支持 .xls 和 .xlsx；逐个检查所有工作表，每个 Sheet 独立导入。",
      ),
    ).toBeInTheDocument();
    const input = container.querySelector("input[type=file]")!;
    expect(input).toHaveAttribute("accept", expect.stringContaining(".xls,"));
    const file = new File(["xls"], "采购.xls", {
      type: "application/vnd.ms-excel",
    });
    fireEvent.change(input, {
      target: { files: [file] },
    });
    fireEvent.click(screen.getByRole("button", { name: "解析全部工作表" }));

    await waitFor(() => expect(onPreview).toHaveBeenCalledWith(file));
    expect(screen.getByText("正确表")).toBeInTheDocument();
    expect(screen.getByText("错误表")).toBeInTheDocument();
    expect(screen.getByText("空表")).toBeInTheDocument();
    expect(screen.getByText("隐藏表")).toBeInTheDocument();
    expect(screen.getByText("隐藏工作表")).toBeInTheDocument();
    expect(
      screen.getByText("该工作表为空，已检查并跳过。"),
    ).toBeInTheDocument();
    expect(screen.getAllByText("2.35").length).toBeGreaterThan(0);
    expect(screen.getAllByText("10.13").length).toBeGreaterThan(0);
    expect(screen.getAllByText("23.75").length).toBeGreaterThan(0);

    const commitButtons = screen.getAllByRole("button", {
      name: "确认导入此 Sheet",
    });
    expect(commitButtons).toHaveLength(3);
    expect(
      commitButtons.filter((button) => !button.hasAttribute("disabled")),
    ).toHaveLength(1);
  });

  it("updates only the committed worksheet while keeping other sheets available", async () => {
    const onCommit = vi.fn().mockResolvedValue({
      batchId: 18,
      sheetName: "正确表",
      importedRows: 1,
      totalQuantity: 2,
      totalAmount: 20,
      importedAt: "2026-07-18 10:30:00",
    });
    const { container } = render(
      <PurchaseImportView
        busy={false}
        onDownloadTemplate={vi.fn().mockResolvedValue(undefined)}
        onPreview={vi.fn().mockResolvedValue(workbookPreview())}
        onCommit={onCommit}
      />,
    );
    const file = new File(["xlsx"], "采购.xlsx");
    fireEvent.change(container.querySelector("input[type=file]")!, {
      target: { files: [file] },
    });
    fireEvent.click(screen.getByRole("button", { name: "解析全部工作表" }));
    const readyButton = (
      await screen.findAllByRole("button", {
        name: "确认导入此 Sheet",
      })
    ).find((button) => !button.hasAttribute("disabled"));
    expect(readyButton).toBeDefined();
    fireEvent.click(readyButton!);

    await waitFor(() =>
      expect(onCommit).toHaveBeenCalledWith(file, "正确表", "a".repeat(64)),
    );
    expect(await screen.findByText(/批次 #18/)).toHaveTextContent(
      "库存流水 1 条",
    );
    expect(screen.getByText("错误表")).toBeInTheDocument();
    expect(screen.getByText("空表")).toBeInTheDocument();
  });
});

function workbookPreview(): PurchaseWorkbookPreview {
  return {
    originalFilename: "采购.xlsx",
    sheetCount: 4,
    sheets: [
      sheetPreview("正确表", "ready", [importRow()], false),
      {
        ...sheetPreview("错误表", "invalid", [importRow()], false),
        fingerprint: null,
        issues: [
          {
            rowNumber: 2,
            column: "金额",
            message: "金额与数量 × 单价不一致",
            severity: "error",
          },
        ],
      },
      sheetPreview("空表", "empty", [], false),
      {
        ...sheetPreview("隐藏表", "duplicate", [importRow()], true),
        fingerprint: "a".repeat(64),
        duplicateOfSheet: "正确表",
        issues: [
          {
            rowNumber: null,
            column: null,
            message: "内容与工作表“正确表”重复",
            severity: "warning",
          },
        ],
      },
    ],
  };
}

function sheetPreview(
  sheetName: string,
  status: PurchaseSheetPreview["status"],
  rows: PurchaseImportRow[],
  hidden: boolean,
): PurchaseSheetPreview {
  return {
    sheetName,
    hidden,
    status,
    fingerprint: status === "ready" ? "a".repeat(64) : null,
    duplicateOfSheet: null,
    duplicateBatch: null,
    rows,
    issues: [],
    summary: {
      rowCount: rows.length,
      distinctItemCount: rows.length ? 1 : 0,
      categoryCount: rows.length ? 1 : 0,
      totalQuantity: rows.length ? 2.345 : 0,
      totalAmount: rows.length ? 23.746 : 0,
      dateFrom: rows.length ? "2026-07-01" : null,
      dateTo: rows.length ? "2026-07-01" : null,
      newItemCount: rows.length ? 1 : 0,
      newSupplierCount: rows.length ? 1 : 0,
    },
  };
}

function importRow(): PurchaseImportRow {
  return {
    rowNumber: 2,
    purchasedAt: "2026-07-01",
    category: "五金类",
    itemName: "螺栓",
    sku: "M8",
    unit: "个",
    quantity: 2.345,
    unitPrice: 10.126,
    totalAmount: 23.746,
    notes: "",
    supplierName: "测试供应商",
    requiresRecycling: false,
  };
}
