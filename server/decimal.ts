export interface DecimalParts {
  coefficient: bigint;
  scale: number;
}

const decimalPattern = /^([+-]?)(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/;

export function canonicalDecimal(value: string | number): string | null {
  if (typeof value === "number" && !Number.isFinite(value)) return null;
  const raw = String(value).trim();
  if (!raw || raw.length > 512) return null;
  const match = raw.match(decimalPattern);
  if (!match) return null;

  const exponent = Number(match[4] ?? 0);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 1_000)
    return null;

  const integerDigits = match[2];
  const fractionDigits = match[3] ?? "";
  let digits = `${integerDigits}${fractionDigits}`.replace(/^0+(?=\d)/, "");
  let scale = fractionDigits.length - exponent;
  if (scale < 0) {
    digits += "0".repeat(-scale);
    scale = 0;
  }
  if (scale > 1_000) return null;

  const sign = match[1] === "-" ? -1n : 1n;
  return formatDecimal(
    normalizeDecimal({ coefficient: sign * BigInt(digits), scale }),
  );
}

export function roundDecimal(value: string, maxScale: number): string {
  const parsed = parseCanonicalDecimal(value);
  if (parsed.scale <= maxScale) return formatDecimal(parsed);

  const divisor = powerOfTen(parsed.scale - maxScale);
  let coefficient = parsed.coefficient / divisor;
  const remainder = absolute(parsed.coefficient % divisor);
  if (remainder * 2n >= divisor)
    coefficient += parsed.coefficient < 0n ? -1n : 1n;
  return formatDecimal(normalizeDecimal({ coefficient, scale: maxScale }));
}

export function addDecimals(values: readonly string[]): string {
  if (!values.length) return "0";
  const parsed = values.map(parseCanonicalDecimal);
  const scale = Math.max(...parsed.map((value) => value.scale));
  const coefficient = parsed.reduce(
    (sum, value) => sum + value.coefficient * powerOfTen(scale - value.scale),
    0n,
  );
  return formatDecimal(normalizeDecimal({ coefficient, scale }));
}

export function subtractDecimals(left: string, right: string): string {
  return formatDecimal(
    subtractDecimalParts(
      parseCanonicalDecimal(left),
      parseCanonicalDecimal(right),
    ),
  );
}

export function multiplyDecimals(left: string, right: string): string {
  const leftValue = parseCanonicalDecimal(left);
  const rightValue = parseCanonicalDecimal(right);
  return formatDecimal(
    normalizeDecimal({
      coefficient: leftValue.coefficient * rightValue.coefficient,
      scale: leftValue.scale + rightValue.scale,
    }),
  );
}

export function decimalDifferenceExceeds(
  left: string,
  right: string,
  tolerance: string,
) {
  const difference = subtractDecimalParts(
    parseCanonicalDecimal(left),
    parseCanonicalDecimal(right),
  );
  return (
    compareDecimalParts(
      {
        coefficient: absolute(difference.coefficient),
        scale: difference.scale,
      },
      parseCanonicalDecimal(tolerance),
    ) > 0
  );
}

export function compareDecimals(left: string, right: string) {
  return compareDecimalParts(
    parseCanonicalDecimal(left),
    parseCanonicalDecimal(right),
  );
}

export function decimalScale(value: string) {
  return parseCanonicalDecimal(value).scale;
}

export function decimalToNumber(value: string) {
  return Number(value);
}

function parseCanonicalDecimal(value: string): DecimalParts {
  const canonical = canonicalDecimal(value);
  if (canonical === null) throw new Error(`Invalid decimal: ${value}`);

  const negative = canonical.startsWith("-");
  const unsigned = negative ? canonical.slice(1) : canonical;
  const [integerDigits, fractionDigits = ""] = unsigned.split(".");
  const coefficient = BigInt(`${integerDigits}${fractionDigits}`);
  return {
    coefficient: negative ? -coefficient : coefficient,
    scale: fractionDigits.length,
  };
}

function subtractDecimalParts(left: DecimalParts, right: DecimalParts) {
  const scale = Math.max(left.scale, right.scale);
  return normalizeDecimal({
    coefficient:
      left.coefficient * powerOfTen(scale - left.scale) -
      right.coefficient * powerOfTen(scale - right.scale),
    scale,
  });
}

function compareDecimalParts(left: DecimalParts, right: DecimalParts) {
  const difference = subtractDecimalParts(left, right);
  return difference.coefficient < 0n ? -1 : difference.coefficient > 0n ? 1 : 0;
}

function normalizeDecimal(value: DecimalParts): DecimalParts {
  if (value.coefficient === 0n) return { coefficient: 0n, scale: 0 };
  let { coefficient, scale } = value;
  while (scale > 0 && coefficient % 10n === 0n) {
    coefficient /= 10n;
    scale -= 1;
  }
  return { coefficient, scale };
}

function formatDecimal(value: DecimalParts) {
  if (value.coefficient === 0n) return "0";
  const sign = value.coefficient < 0n ? "-" : "";
  const digits = absolute(value.coefficient).toString();
  if (value.scale === 0) return `${sign}${digits}`;
  if (digits.length <= value.scale)
    return `${sign}0.${"0".repeat(value.scale - digits.length)}${digits}`;
  return `${sign}${digits.slice(0, -value.scale)}.${digits.slice(-value.scale)}`;
}

function powerOfTen(exponent: number) {
  return 10n ** BigInt(exponent);
}

function absolute(value: bigint) {
  return value < 0n ? -value : value;
}
