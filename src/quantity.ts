export function normalizeQuantity(value: number) {
  return Number.isFinite(value) ? Number(value.toFixed(3)) : value;
}

export function formatQuantity(value: number | string) {
  if (typeof value === "number") return String(normalizeQuantity(value));

  const normalized = value.trim();
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(normalized);
  if (!match) return normalized;

  const integerDigits = match[2].replace(/^0+(?=\d)/, "");
  const fractionDigits = (match[3] ?? "").replace(/0+$/, "");
  const sign = integerDigits === "0" && !fractionDigits ? "" : match[1];
  return `${sign}${integerDigits}${fractionDigits ? `.${fractionDigits}` : ""}`;
}

export function formatSignedQuantity(
  value: number,
  sourceQuantity?: string | null,
) {
  const magnitude = formatQuantity(sourceQuantity ?? Math.abs(value)).replace(
    /^[+-]/,
    "",
  );
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  return `${sign}${magnitude}`;
}
