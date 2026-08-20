import { describe, expect, it } from "vitest";
import type { AppDatabase, Statement } from "../db";
import {
  canonicalSupplierName,
  getOrCreateSupplier,
} from "./supplierRepository";

describe("supplier name canonicalization", () => {
  it.each([
    ["重庆明云 商贸\n有限公司", "重庆明云商贸有限公司"],
    ["重庆明云商贸", "重庆明云商贸有限公司"],
    [
      "重庆市高新科技产业开发区平增链条\n经营部",
      "重庆市高新科技产业开发区平增链条经营部",
    ],
    ["浙江英德尔密封件\n有限公司", "浙江英德尔密封件有限公司"],
    ["深圳市中赛智科技有限公司（已付款）", "深圳市中赛智科技有限公司"],
    ["重庆维荣物资有限公司(直发合川厂）", "重庆维荣物资有限公司"],
    ["重庆国挚电机有限公司\n（重庆隆牌科技有限公司）", "重庆国挚电机有限公司"],
    ["江津市耀华实心轮胎厂", "天津市耀华实心轮胎厂"],
    ["重庆盛东鸿机电设备有限公司", "重庆盛东鸿有限公司"],
    ["铜梁德丰模具", "德丰磨具厂"],
    ["高中明", "高中民"],
    ["重庆龙乾标\n准件有限公司", "重庆龙乾标准件有限公司"],
    [
      "重庆旺昌机械设备有限公司(重庆凯之宏机械设备有限公司）",
      "重庆旺昌机械设备有限公司",
    ],
  ])("maps %s to %s", (input, expected) => {
    expect(canonicalSupplierName(input)).toBe(expected);
  });

  it("keeps the existing display text for an unrecognized supplier", () => {
    expect(canonicalSupplierName("  重庆 合法供应商  ")).toBe(
      "重庆 合法供应商",
    );
  });

  it("looks up aliases by their canonical name instead of creating a duplicate", async () => {
    const lookups: unknown[][] = [];
    const db = databaseStub((sql) => ({
      all: async () => [],
      get: async <T>(...params: unknown[]) => {
        lookups.push([sql, ...params]);
        return { id: 759, source: "purchase" } as T;
      },
      run: async () => ({ changes: 0, insertId: 0 }),
    }));

    await expect(
      getOrCreateSupplier(db, "重庆明云 商贸\n有限公司", "purchase"),
    ).resolves.toBe(759);
    expect(lookups[0]).toEqual([
      "SELECT id, source FROM suppliers WHERE name = ?",
      "重庆明云商贸有限公司",
    ]);
  });
});

function databaseStub(statement: (sql: string) => Statement): AppDatabase {
  const db: AppDatabase = {
    prepare: statement,
    exec: async () => undefined,
    query: async <T>() => [] as T[],
    transaction: async <T>(fn: (transaction: AppDatabase) => Promise<T>) =>
      fn(db),
    close: async () => undefined,
  };
  return db;
}
