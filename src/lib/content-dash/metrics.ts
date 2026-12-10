import { Breakdown, Compare } from "./types";

export interface Windows {
  /** Days in the current window. */
  days: number;
  /** Inclusive YYYY-MM-DD bounds of the range picked in the top bar. */
  currentFrom: string;
  currentTo: string;
  /** The same number of days right before it, for the "vs prior" figures. Null for "All time". */
  previousFrom: string;
  previousTo: string;
  hasPrevious: boolean;
}

export function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function shift(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDay(d);
}

/** Longer than this and there is no "prior period" worth comparing (the "All time" preset). */
const MAX_COMPARE_DAYS = 400;

/**
 * The page's date range (from the top-bar picker: Today, Yesterday, Last 7d, …) plus the
 * equal-length period right before it. Calendar days, inclusive.
 */
export function windowsFor(from: string, to: string): Windows {
  const a = from <= to ? from : to;
  const b = from <= to ? to : from;
  const days =
    Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;
  const hasPrevious = days <= MAX_COMPARE_DAYS;
  const previousTo = shift(a, -1);
  const previousFrom = shift(a, -days);
  return {
    days,
    currentFrom: a,
    currentTo: b,
    previousFrom: hasPrevious ? previousFrom : previousTo,
    previousTo: hasPrevious ? previousTo : shift(previousTo, -1),
    hasPrevious,
  };
}

/** The span to ask a source for: both windows when there is a prior period, else the current one. */
export function querySpan(w: Windows): { dateFrom: string; dateTo: string } {
  return { dateFrom: w.hasPrevious ? w.previousFrom : w.currentFrom, dateTo: w.currentTo };
}

export function inWindow(date: string | null, from: string, to: string): boolean {
  if (!date) return false;
  const day = date.slice(0, 10);
  return day >= from && day <= to;
}

/** Split dated rows into the current and previous windows. */
export function splitWindows<T>(rows: T[], dateOf: (row: T) => string | null, w: Windows) {
  return {
    current: rows.filter((r) => inWindow(dateOf(r), w.currentFrom, w.currentTo)),
    previous: rows.filter((r) => inWindow(dateOf(r), w.previousFrom, w.previousTo)),
  };
}

export function sum<T>(rows: T[], pick: (row: T) => number | null | undefined): number {
  let total = 0;
  for (const r of rows) {
    const v = pick(r);
    if (typeof v === "number" && Number.isFinite(v)) total += v;
  }
  return total;
}

/** Sum over both windows. */
export function compareSum<T>(
  split: { current: T[]; previous: T[] },
  pick: (row: T) => number | null | undefined,
): Compare {
  return { current: sum(split.current, pick), previous: sum(split.previous, pick) };
}

export function ratio(numerator: number | null, denominator: number | null): number | null {
  if (numerator === null || denominator === null || denominator <= 0) return null;
  return numerator / denominator;
}

export function compareRatio(a: Compare, b: Compare): Compare {
  return { current: ratio(a.current, b.current), previous: ratio(a.previous, b.previous) };
}

export function compareAdd(...parts: Compare[]): Compare {
  const add = (key: "current" | "previous") =>
    parts.every((p) => p[key] === null) ? null : parts.reduce((s, p) => s + (p[key] ?? 0), 0);
  return { current: add("current"), previous: add("previous") };
}

export const NOT_TRACKED: Compare = { current: null, previous: null };

/** Weighted average of a per-row value (e.g. watch time weighted by views). Rows with a null value are skipped. */
export function weightedAverage<T>(
  rows: T[],
  value: (row: T) => number | null,
  weight: (row: T) => number,
): number | null {
  let num = 0;
  let den = 0;
  for (const r of rows) {
    const v = value(r);
    const w = weight(r);
    if (v === null || !Number.isFinite(v) || w <= 0) continue;
    num += v * w;
    den += w;
  }
  return den > 0 ? num / den : null;
}

/** Turn label -> amount totals into shares, largest first (or in a fixed order), folding the tail into "Other". */
export function toBreakdown(
  totals: Map<string, number>,
  options?: { order?: string[]; limit?: number },
): Breakdown[] {
  const total = Array.from(totals.values()).reduce((s, v) => s + Math.max(v, 0), 0);
  if (total <= 0) return [];
  let entries = Array.from(totals.entries()).map(([label, value]) => ({
    label,
    value: Math.max(value, 0),
  }));
  if (options?.order) {
    const order = options.order;
    const rank = (l: string) => (order.indexOf(l) === -1 ? order.length : order.indexOf(l));
    entries.sort((a, b) => rank(a.label) - rank(b.label));
  } else {
    entries.sort((a, b) => b.value - a.value);
  }
  if (options?.limit && entries.length > options.limit) {
    const kept = entries.slice(0, options.limit);
    const rest = entries.slice(options.limit).reduce((s, e) => s + e.value, 0);
    entries = [...kept, { label: "Other", value: rest }];
  }
  return entries.map((e) => ({ label: e.label, share: e.value / total }));
}

export function addTo(map: Map<string, number>, label: string | null, amount: number) {
  if (!label) return;
  map.set(label, (map.get(label) ?? 0) + amount);
}
