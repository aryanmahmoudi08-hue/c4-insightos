import { Compare, ChannelSummary, DailyViews, TopContent } from "../types";
import { Windows, compareRatio, inWindow, NOT_TRACKED } from "../metrics";
import { WindsorRow, numOrNull, str } from "../windsorClient";

/** Merge rows that share a date (Windsor returns one row per source table) into one row per day. */
export function byDate(rows: WindsorRow[]): WindsorRow[] {
  const days = new Map<string, WindsorRow>();
  for (const row of rows) {
    const date = str(row.date)?.slice(0, 10);
    if (!date) continue;
    const day = days.get(date) ?? { date };
    for (const [k, v] of Object.entries(row)) {
      if (k === "date") continue;
      const n = numOrNull(v);
      if (n !== null) day[k] = (numOrNull(day[k]) ?? 0) + n;
      else if (day[k] === undefined && v !== null && v !== "") day[k] = v;
    }
    days.set(date, day);
  }
  return Array.from(days.values()).sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

/** Sum a field over rows; null when no row carries the field at all (so "not reported" never shows as 0). */
export function sumField(rows: WindsorRow[], field: string): number | null {
  let seen = false;
  let total = 0;
  for (const r of rows) {
    const v = numOrNull(r[field]);
    if (v === null) continue;
    seen = true;
    total += v;
  }
  return seen ? total : null;
}

export function splitRows(rows: WindsorRow[], w: Windows, dateField = "date") {
  const dateOf = (r: WindsorRow) => str(r[dateField]);
  return {
    current: rows.filter((r) => inWindow(dateOf(r), w.currentFrom, w.currentTo)),
    previous: rows.filter((r) => inWindow(dateOf(r), w.previousFrom, w.previousTo)),
  };
}

export function compareField(
  split: { current: WindsorRow[]; previous: WindsorRow[] },
  ...fields: string[]
): Compare {
  const pick = (rows: WindsorRow[]) => {
    const parts = fields.map((f) => sumField(rows, f));
    return parts.every((p) => p === null) ? null : parts.reduce<number>((s, p) => s + (p ?? 0), 0);
  };
  return { current: pick(split.current), previous: pick(split.previous) };
}

/** Same as compareField, but over typed items. */
export function compareItems<T>(
  split: { current: T[]; previous: T[] },
  pick: (item: T) => number,
): Compare {
  const total = (items: T[]) => items.reduce((s, i) => s + pick(i), 0);
  return { current: total(split.current), previous: total(split.previous) };
}

export function countItems<T>(split: { current: T[]; previous: T[] }): Compare {
  return { current: split.current.length, previous: split.previous.length };
}

export function emptySummary(viewsLabel: string): ChannelSummary {
  return {
    followers: null,
    newFollowers: NOT_TRACKED,
    views: NOT_TRACKED,
    viewsLabel,
    engagements: NOT_TRACKED,
    engagementRate: NOT_TRACKED,
    posts: NOT_TRACKED,
    viewsPerPost: NOT_TRACKED,
    linkClicks: NOT_TRACKED,
    watchHours: NOT_TRACKED,
    topContent: null,
  };
}

export function buildSummary(input: {
  followers: number | null;
  newFollowers: Compare;
  views: Compare;
  viewsLabel: string;
  engagements: Compare;
  posts: Compare;
  contentViews: Compare;
  linkClicks: Compare;
  watchHours: Compare;
  topContent: TopContent | null;
}): ChannelSummary {
  return {
    followers: input.followers,
    newFollowers: input.newFollowers,
    views: input.views,
    viewsLabel: input.viewsLabel,
    engagements: input.engagements,
    engagementRate: compareRatio(input.engagements, input.views),
    posts: input.posts,
    viewsPerPost: compareRatio(input.contentViews, input.posts),
    linkClicks: input.linkClicks,
    watchHours: input.watchHours,
    topContent: input.topContent,
  };
}

export function dailySeries<T extends { date: string }>(
  days: T[],
  views: (d: T) => number,
  w: Windows,
): DailyViews[] {
  return days
    .filter((d) => inWindow(d.date, w.currentFrom, w.currentTo))
    .map((d) => ({ date: d.date, views: views(d) }));
}

export function topBy<T>(items: T[], score: (i: T) => number): T | null {
  let best: T | null = null;
  for (const i of items) if (best === null || score(i) > score(best)) best = i;
  return best;
}

export function engagementRate(engagements: number, views: number): number {
  return views > 0 ? engagements / views : 0;
}
