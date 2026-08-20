import type { ZodType } from "zod";
import { AppError } from "./errors";

export function parseInput<T>(schema: ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;

  throw new AppError(400, "请求数据格式错误", result.error.flatten());
}
