export const rawMaterialWeightMaxScale = 6;
export const rawMaterialLegacyWeightScale = 3;

export type RawMaterialWeightInput = string | number;

export interface RawMaterialWeightValue {
  value: number;
  scale: number;
}

const decimalPattern = /^([+-]?)(\d+)(?:\.(\d+))?$/;

export function parseRawMaterialDecimal(
  input: RawMaterialWeightInput,
): RawMaterialWeightValue | null {
  if (typeof input === "number") {
    if (!Number.isFinite(input)) return null;
    const rendered = input.toLocaleString("en-US", {
      useGrouping: false,
      maximumFractionDigits: 20,
    });
    const match = rendered.match(decimalPattern);
    if (!match) return null;
    const scale = match[3]?.length ?? 0;
    if (scale > rawMaterialWeightMaxScale) return null;
    return {
      value: input,
      scale: Math.max(rawMaterialLegacyWeightScale, scale),
    };
  }

  const raw = input.trim();
  const match = raw.match(decimalPattern);
  if (!match) return null;
  const scale = match[3]?.length ?? 0;
  if (scale > rawMaterialWeightMaxScale) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? { value, scale } : null;
}

export function parseRawMaterialWeight(
  input: RawMaterialWeightInput,
): RawMaterialWeightValue | null {
  const parsed = parseRawMaterialDecimal(input);
  return parsed && parsed.value > 0 ? parsed : null;
}

export function normalizeRawMaterialWeightScale(value: unknown) {
  const scale = Number(value);
  return Number.isInteger(scale) &&
    scale >= 0 &&
    scale <= rawMaterialWeightMaxScale
    ? scale
    : rawMaterialLegacyWeightScale;
}

export function maxRawMaterialWeightScale(scales: readonly number[]) {
  return scales.reduce(
    (maximum, scale) =>
      Math.max(maximum, normalizeRawMaterialWeightScale(scale)),
    0,
  );
}

export function formatRawMaterialWeight(value: number, scale: number) {
  return Number.isFinite(value)
    ? value.toFixed(normalizeRawMaterialWeightScale(scale))
    : "";
}
