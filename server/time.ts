const BEIJING_TIME_ZONE = "Asia/Shanghai";

const beijingDateTimeFormatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: BEIJING_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
  hourCycle: "h23",
});

const beijingDateFormatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: BEIJING_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function utcToBeijing(value: string | null): string | null {
  if (!value) return null;

  const date = parseUtcDateTime(value);
  if (!date) return value;

  return formatBeijingDateTime(date);
}

export function formatBeijingDateTime(date = new Date()): string {
  const parts: Record<string, string> = {};
  for (const part of beijingDateTimeFormatter.formatToParts(date)) {
    if (part.type !== "literal") parts[part.type] = part.value;
  }

  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

export function formatBeijingDate(date = new Date()): string {
  const parts: Record<string, string> = {};
  for (const part of beijingDateFormatter.formatToParts(date)) {
    if (part.type !== "literal") parts[part.type] = part.value;
  }

  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function beijingDateToUtcDateTime(value: string): string {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return value;

  const [, year, month, day] = match;
  const utcDate = new Date(
    Date.UTC(Number(year), Number(month) - 1, Number(day), -8, 0, 0),
  );
  return utcDate.toISOString().slice(0, 19).replace("T", " ");
}

function parseUtcDateTime(value: string): Date | null {
  const trimmed = value.trim();
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)
    ? `${trimmed.replace(" ", "T")}Z`
    : trimmed;
  const date = new Date(normalized);

  return Number.isNaN(date.getTime()) ? null : date;
}
