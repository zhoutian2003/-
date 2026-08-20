// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LoginScreen } from "./AppShell";

afterEach(cleanup);

describe("LoginScreen", () => {
  it("shows the anonymized portfolio branding", () => {
    const { container } = render(<LoginScreen onLogin={vi.fn()} />);

    expect(screen.getByText("XX公司")).toBeInTheDocument();
    expect(container.querySelector(".brandMark")).toHaveTextContent("XX");
    expect(container.querySelector(".brandMark img")).not.toBeInTheDocument();
  });

  it("submits the entered credentials", async () => {
    const onLogin = vi.fn().mockResolvedValue(undefined);
    render(<LoginScreen onLogin={onLogin} />);

    fireEvent.change(screen.getByLabelText("用户名"), {
      target: { value: "warehouse" },
    });
    fireEvent.change(screen.getByLabelText("密码"), {
      target: { value: "warehouse123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "登录" }));

    await waitFor(() =>
      expect(onLogin).toHaveBeenCalledWith("warehouse", "warehouse123"),
    );
  });

  it("shows a login error without clearing the form", async () => {
    const onLogin = vi.fn().mockRejectedValue(new Error("用户名或密码错误"));
    render(<LoginScreen onLogin={onLogin} />);

    fireEvent.change(screen.getByLabelText("用户名"), {
      target: { value: "warehouse" },
    });
    fireEvent.change(screen.getByLabelText("密码"), {
      target: { value: "wrong" },
    });
    fireEvent.click(screen.getByRole("button", { name: "登录" }));

    expect(await screen.findByText("用户名或密码错误")).toBeInTheDocument();
    expect(screen.getByLabelText("用户名")).toHaveValue("warehouse");
  });
});
