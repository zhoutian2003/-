const twoDecimalFormatter = new Intl.NumberFormat("zh-CN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatTwoDecimals(value: number | string) {
  return twoDecimalFormatter.format(
    typeof value === "string" ? Number(value) : value,
  );
}
