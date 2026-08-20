import { createHash } from "node:crypto";

const passwordNamespace = "warehouse-demo:v2";

export function hashPassword(password: string) {
  return `sha256:${createHash("sha256").update(`${passwordNamespace}:${password}`).digest("hex")}`;
}
