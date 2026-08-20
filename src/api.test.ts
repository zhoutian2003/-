// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";

function response(
  body: unknown,
  ok = true,
  status = 200,
  headers: HeadersInit = {},
) {
  return {
    ok,
    status,
    statusText: ok ? "OK" : "Unauthorized",
    headers: new Headers(headers),
    json: vi.fn().mockResolvedValue(body),
    blob: vi.fn().mockResolvedValue(body),
  };
}

describe("browser authentication", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it("keeps the access token in the current tab and sends it as a bearer token", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        response({
          user: { username: "warehouse" },
          accessToken: "tab-token",
        }) as unknown as Response,
      )
      .mockResolvedValueOnce(
        response({ user: { username: "warehouse" } }) as unknown as Response,
      );

    await api.login("warehouse", "warehouse123");
    expect(sessionStorage.getItem("warehouse_access_token")).toBe("tab-token");

    await api.session();
    const [, options] = fetchMock.mock.calls[1];
    const headers = options?.headers as Headers;
    expect(headers.get("Authorization")).toBe("Bearer tab-token");
    expect(options?.credentials).toBe("omit");
  });

  it("does not use a shared cookie session when this tab has no token", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");

    await expect(api.session()).resolves.toEqual({ user: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("downloads exports with the tab bearer token and server filename", async () => {
    const workbook = new Blob(["workbook"]);
    const createObjectURL = vi.fn().mockReturnValue("blob:warehouse-export");
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: revokeObjectURL,
    });
    let clickedDownload = "";
    let clickedHref = "";
    let clickedLinkWasAttached = false;
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clickedDownload = this.download;
      clickedHref = this.href;
      clickedLinkWasAttached = document.body.contains(this);
    });
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        response({
          user: { username: "boss" },
          accessToken: "boss-tab-token",
        }) as unknown as Response,
      )
      .mockResolvedValueOnce(
        response(workbook, true, 200, {
          "Content-Disposition":
            "attachment; filename*=UTF-8''%E5%BA%93%E5%AD%98%E6%B5%81%E6%B0%B4.xlsx",
        }) as unknown as Response,
      );

    await api.login("boss", "boss123");
    await api.downloadExport("/api/export/movements.xlsx?date=2026");

    const [, options] = fetchMock.mock.calls[1];
    const headers = options?.headers as Headers;
    expect(headers.get("Authorization")).toBe("Bearer boss-tab-token");
    expect(options?.credentials).toBe("omit");
    expect(createObjectURL).toHaveBeenCalledWith(workbook);
    expect(clickedDownload).toBe("库存流水.xlsx");
    expect(clickedHref).toBe("blob:warehouse-export");
    expect(clickedLinkWasAttached).toBe(true);
    expect(
      document.querySelector('a[href="blob:warehouse-export"]'),
    ).toBeNull();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:warehouse-export");
  });

  it("clears an expired token and does not create a download on 401", async () => {
    sessionStorage.setItem("warehouse_access_token", "expired-token");
    const createObjectURL = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: createObjectURL,
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      response({ error: "请先登录" }, false, 401) as unknown as Response,
    );

    await expect(
      api.downloadExport("/api/export/movements.xlsx"),
    ).rejects.toThrow("请先登录");
    expect(sessionStorage.getItem("warehouse_access_token")).toBeNull();
    expect(createObjectURL).not.toHaveBeenCalled();
  });
});

describe("purchase workbook upload", () => {
  afterEach(() => {
    window.sessionStorage.clear();
    vi.unstubAllGlobals();
  });

  it.each([
    ["采购.xls", "application/vnd.ms-excel"],
    [
      "采购.xlsx",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ],
  ])("uses the correct MIME type for %s", async (filename, contentType) => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ originalFilename: filename, sheets: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const file = new File(["workbook"], filename);

    await api.previewPurchaseWorkbook(file);

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/inbound/import/preview");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(file);
    const headers = new Headers(init.headers);
    expect(headers.get("Content-Type")).toBe(contentType);
    expect(headers.get("X-File-Name")).toBe(encodeURIComponent(filename));
  });
});
