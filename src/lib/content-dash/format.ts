export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(
    value,
  );
}

export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value);
}

export function formatPercent(value: number, fractionDigits = 1): string {
  if (!Number.isFinite(value)) return "0%";
  return `${(value * 100).toFixed(fractionDigits)}%`;
}

/** Seconds -> "8.4s", "1m 05s", "1h 02m". */
export function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return "—";
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  if (seconds < 3600) {
    const m = Math.floor(seconds / 60);
    const s = Math.round(seconds % 60);
    return `${m}m ${String(s).padStart(2, "0")}s`;
  }
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

export function formatHours(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours)) return "—";
  return hours >= 100 ? `${formatCompactNumber(hours)} h` : `${hours.toFixed(1)} h`;
}

export type ValueFormat =
  "number" | "compact" | "percent" | "duration" | "hours" | "decimal" | "money" | "moneyCompact";

/** Dollars -> "$50,024" (or "$50K" compact). */
export function formatMoney(dollars: number | null, compact = false): string {
  if (dollars === null || !Number.isFinite(dollars)) return "—";
  // Small amounts (cost per click, CPM, cost per lead) keep their cents.
  const cents = !compact && Math.abs(dollars) < 100 && !Number.isInteger(dollars);
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents ? 2 : 0,
    maximumFractionDigits: cents ? 2 : compact && Math.abs(dollars) >= 1000 ? 1 : 0,
    notation: compact && Math.abs(dollars) >= 1000 ? "compact" : "standard",
  }).format(dollars);
}

export function formatValue(value: number | null, format: ValueFormat): string {
  if (value === null || !Number.isFinite(value)) return "—";
  switch (format) {
    case "money":
      return formatMoney(value);
    case "moneyCompact":
      return formatMoney(value, true);
    case "compact":
      return formatCompactNumber(value);
    case "percent":
      return formatPercent(value);
    case "duration":
      return formatDuration(value);
    case "hours":
      return formatHours(value);
    case "decimal":
      return value.toFixed(2);
    default:
      return formatNumber(value);
  }
}

/** Relative change between two periods, or null when there is no baseline. */
export function change(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || previous === 0) return null;
  return (current - previous) / Math.abs(previous);
}

export function formatDate(value: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function formatShortDate(value: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export function truncate(text: string | null, maxLength: number): string {
  if (!text) return "—";
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}
