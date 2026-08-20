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
import { RecyclingView } from "./App";
import type { RecyclingRecord } from "../shared/contracts";

afterEach(cleanup);

describe("RecyclingView", () => {
  it("filters the pending table by usage person from the top-right search", () => {
    render(
      <RecyclingView
        records={[
          recyclingRecord(1, "张三", "安全帽"),
          recyclingRecord(2, "李四", "防护手套"),
        ]}
        canRecover={false}
        canExport={false}
        onRecover={vi.fn().mockResolvedValue(true)}
        busy={false}
      />,
    );

    const heading = screen.getByRole("heading", { name: "待回收列表" });
    const pendingSection = heading.closest("section") as HTMLElement;
    const title = heading.closest(".panelTitle") as HTMLElement;
    const search = within(title).getByLabelText("搜索待回收使用人");

    expect(search).toHaveClass("tableSearchInput");
    expect(search).toHaveAttribute("placeholder", "搜索使用人");
    expect(within(pendingSection).getByText("张三")).toBeInTheDocument();
    expect(within(pendingSection).getByText("李四")).toBeInTheDocument();

    fireEvent.change(search, { target: { value: "  李  " } });

    expect(within(pendingSection).queryByText("张三")).not.toBeInTheDocument();
    expect(within(pendingSection).getByText("李四")).toBeInTheDocument();
    expect(
      within(pendingSection).getByText("共 1 条，每页 10 行，当前 1-1 条"),
    ).toBeInTheDocument();

    fireEvent.change(search, { target: { value: "不存在" } });

    expect(within(pendingSection).getByText("暂无数据")).toBeInTheDocument();
    const body = pendingSection.querySelector("tbody") as HTMLElement;
    expect(within(body).getAllByRole("row")).toHaveLength(10);
  });

  it("submits a decimal recovery quantity", async () => {
    const onRecover = vi.fn().mockResolvedValue(true);
    render(
      <RecyclingView
        records={[{ ...recyclingRecord(1, "张三", "安全帽"), quantity: 1.25 }]}
        canRecover
        canExport={false}
        onRecover={onRecover}
        busy={false}
      />,
    );

    const quantityInput = screen.getByLabelText("本次回收数量");
    expect(quantityInput).toHaveAttribute("min", "0.001");
    expect(quantityInput).toHaveAttribute("step", "0.001");
    fireEvent.change(quantityInput, { target: { value: "0.5" } });
    fireEvent.click(screen.getByRole("button", { name: "回收" }));

    await waitFor(() =>
      expect(onRecover).toHaveBeenCalledWith([1], expect.any(String), 0.5),
    );
  });
});

function recyclingRecord(
  id: number,
  usagePersonName: string,
  itemName: string,
): RecyclingRecord {
  return {
    id,
    itemId: id,
    movementId: id,
    itemName,
    sku: `SKU-${id}`,
    category: "劳保用品",
    unit: "件",
    usagePersonName,
    quantity: 1,
    outboundNotes: "",
    outboundAt: "2026-08-01 09:00:00",
    recoveredAt: null,
    recoveryOperatorName: "",
    createdAt: "2026-08-01 09:00:00",
    updatedAt: "2026-08-01 09:00:00",
  };
}
