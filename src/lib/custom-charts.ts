/**
 * Charts an admin adds to any page in Customize: pick the data (leads,
 * payments, calls, clients), what to measure (a count, or a money total) and
 * what to split it by (source, processor, closer, status, offer… or over
 * time). Saved on the workspace with the card layout, so the whole team sees
 * them, and they follow the page's date range.
 *
 * Everything here is pure: the component fetches rows with the columns
 * listed in DATASETS and hands them to `aggregateChart`.
 */
import { PROCESSOR_LABELS, PAYMENT_TYPE_LABELS } from "@/lib/payments-ledger";

export type ChartType = "bar" | "pie" | "line" | "table";
export type DatasetKey = "leads" | "payments" | "calls" | "clients";

export type CustomChart = {
  id: string;
  /** pageKey() of the page it sits on. */
  page: string;
  title: string;
  type: ChartType;
  dataset: DatasetKey;
  measure: string;
  groupBy: string;
  /** A table's columns (measure keys), in order. Charts use `measure`. */
  columns: string[];
};

type Row = Record<string, unknown>;

export type Measure = {
  key: string;
  label: string;
  money: boolean;
  /** The row's contribution; null leaves it out. */
  value: (r: Row) => number | null;
};

export type Dimension = {
  key: string;
  label: string;
  /** The row's group; null/empty falls into "Not set". "time" groups by date. */
  value?: (r: Row, ctx: LabelCtx) => string | null;
};

export type LabelCtx = { memberName?: (id: string) => string | undefined };

export type Dataset = {
  key: DatasetKey;
  label: string;
  table: string;
  select: string;
  /** Column the page's date range filters on. */
  dateColumn: string;
  /** A `date` column (yyyy-mm-dd) rather than a timestamp. */
  dateOnly?: boolean;
  measures: Measure[];
  dimensions: Dimension[];
};

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const humanize = (v: unknown) => {
  const s = str(v);
  return s ? s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : null;
};
const COUNT = (label: string): Measure => ({ key: "count", label, money: false, value: () => 1 });
export const TIME_DIMENSION: Dimension = { key: "time", label: "Over time" };

export const DATASETS: Record<DatasetKey, Dataset> = {
  leads: {
    key: "leads",
    label: "Leads",
    table: "leads",
    select: "id, created_at, source_connector, status, pipeline_stage",
    dateColumn: "created_at",
    measures: [COUNT("Number of leads")],
    dimensions: [
      TIME_DIMENSION,
      { key: "source", label: "Source", value: (r) => humanize(r.source_connector) },
      { key: "status", label: "Status", value: (r) => humanize(r.status) },
      { key: "stage", label: "Pipeline stage", value: (r) => humanize(r.pipeline_stage) },
    ],
  },
  payments: {
    key: "payments",
    label: "Payments",
    table: "payments",
    select:
      "id, collected_at, amount_cents, status, processor, payment_type, closer_member_id, setter_member_id",
    dateColumn: "collected_at",
    measures: [
      {
        key: "cash",
        label: "Cash collected",
        money: true,
        value: (r) => (r.status === "paid" ? num(r.amount_cents) : null),
      },
      COUNT("Number of payments"),
      {
        key: "failed",
        label: "Failed payments",
        money: false,
        value: (r) => (r.status === "failed" ? 1 : null),
      },
    ],
    dimensions: [
      TIME_DIMENSION,
      {
        key: "processor",
        label: "Processor",
        value: (r) => {
          const p = str(r.processor);
          return p ? ((PROCESSOR_LABELS as Record<string, string>)[p] ?? humanize(p)) : null;
        },
      },
      {
        key: "type",
        label: "Payment type",
        value: (r) => {
          const t = str(r.payment_type);
          return t ? ((PAYMENT_TYPE_LABELS as Record<string, string>)[t] ?? humanize(t)) : null;
        },
      },
      { key: "status", label: "Status", value: (r) => humanize(r.status) },
      {
        key: "closer",
        label: "Closer",
        value: (r, ctx) => {
          const id = str(r.closer_member_id);
          return id ? (ctx.memberName?.(id) ?? null) : null;
        },
      },
      {
        key: "setter",
        label: "Setter",
        value: (r, ctx) => {
          const id = str(r.setter_member_id);
          return id ? (ctx.memberName?.(id) ?? null) : null;
        },
      },
    ],
  },
  calls: {
    key: "calls",
    label: "Sales calls",
    table: "calls",
    select: "id, scheduled_for, status, showed, closed, closer_name, cash_collected_cents",
    dateColumn: "scheduled_for",
    measures: [
      COUNT("Number of calls"),
      { key: "shows", label: "Shows", money: false, value: (r) => (r.showed ? 1 : null) },
      { key: "closes", label: "Closes", money: false, value: (r) => (r.closed ? 1 : null) },
      {
        key: "cash",
        label: "Cash collected",
        money: true,
        value: (r) => num(r.cash_collected_cents),
      },
    ],
    dimensions: [
      TIME_DIMENSION,
      { key: "closer", label: "Closer", value: (r) => str(r.closer_name) },
      {
        key: "outcome",
        label: "Outcome",
        value: (r) => (r.closed ? "Closed" : r.showed ? "Showed, not closed" : "Didn't show"),
      },
      { key: "status", label: "Status", value: (r) => humanize(r.status) },
    ],
  },
  clients: {
    key: "clients",
    label: "Clients",
    table: "clients",
    select: "id, start_date, offer_name, status, contract_value_cents",
    dateColumn: "start_date",
    dateOnly: true,
    measures: [
      COUNT("New clients"),
      {
        key: "contract",
        label: "Contract value",
        money: true,
        value: (r) => num(r.contract_value_cents),
      },
    ],
    dimensions: [
      TIME_DIMENSION,
      { key: "offer", label: "Offer", value: (r) => str(r.offer_name) },
      { key: "status", label: "Status", value: (r) => humanize(r.status) },
    ],
  },
};

export const DATASET_KEYS = Object.keys(DATASETS) as DatasetKey[];
export const CHART_TYPES: ChartType[] = ["bar", "pie", "line", "table"];

/** Pie needs categories; line needs time. A table works with either. */
export function chartTypesFor(groupBy: string): ChartType[] {
  return groupBy === "time" ? ["bar", "line", "table"] : ["bar", "pie", "table"];
}

/** Most columns a table can have. */
export const MAX_COLUMNS = 6;

/** Keeps a chart's pieces consistent after one of them changes. */
export function normalizeChart(c: CustomChart): CustomChart {
  const ds = DATASETS[c.dataset] ?? DATASETS.leads;
  const measure = ds.measures.some((m) => m.key === c.measure) ? c.measure : ds.measures[0].key;
  const groupBy = ds.dimensions.some((d) => d.key === c.groupBy) ? c.groupBy : ds.dimensions[1].key;
  const types = chartTypesFor(groupBy);
  const valid = new Set(ds.measures.map((m) => m.key));
  const columns = [...new Set((c.columns ?? []).filter((k) => valid.has(k)))].slice(0, MAX_COLUMNS);
  return {
    ...c,
    dataset: ds.key,
    measure,
    groupBy,
    type: types.includes(c.type) ? c.type : types[0],
    columns: columns.length ? columns : [measure],
  };
}

/** "Cash collected by processor". */
export function describeChart(c: CustomChart): string {
  const ds = DATASETS[c.dataset];
  const m = ds.measures.find((x) => x.key === c.measure);
  const d = ds.dimensions.find((x) => x.key === c.groupBy);
  if (!m || !d) return ds.label;
  if (c.type === "table")
    return d.key === "time" ? `${ds.label} over time` : `${ds.label} by ${d.label.toLowerCase()}`;
  return d.key === "time" ? `${m.label} over time` : `${m.label} by ${d.label.toLowerCase()}`;
}

/** Drops stored charts that no longer make sense (a removed dataset). */
export function parseCharts(raw: unknown): CustomChart[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomChart[] = [];
  for (const x of raw) {
    if (!x || typeof x !== "object") continue;
    const o = x as Record<string, unknown>;
    if (typeof o.id !== "string" || typeof o.page !== "string") continue;
    if (typeof o.dataset !== "string" || !(o.dataset in DATASETS)) continue;
    out.push(
      normalizeChart({
        id: o.id,
        page: o.page,
        title: typeof o.title === "string" ? o.title : "",
        type: CHART_TYPES.includes(o.type as ChartType) ? (o.type as ChartType) : "bar",
        dataset: o.dataset as DatasetKey,
        measure: typeof o.measure === "string" ? o.measure : "",
        groupBy: typeof o.groupBy === "string" ? o.groupBy : "",
        columns: Array.isArray(o.columns)
          ? o.columns.filter((k): k is string => typeof k === "string")
          : [],
      }),
    );
  }
  return out;
}

export type ChartPoint = { label: string; value: number };

/** Most categories a bar or pie shows before the rest become "Other". */
export const MAX_SLICES = 8;

const DAY = 86400e3;
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);
const parseDay = (d: string) => Date.parse(`${d}T00:00:00Z`);

/** Day buckets up to two months, weeks up to a year, months beyond. */
export function timeGrain(from: string, to: string): "day" | "week" | "month" {
  const days = (parseDay(to) - parseDay(from)) / DAY + 1;
  return days <= 62 ? "day" : days <= 366 ? "week" : "month";
}

function bucketOf(day: string, grain: "day" | "week" | "month"): string {
  if (grain === "day") return day;
  if (grain === "month") return `${day.slice(0, 7)}-01`;
  const t = parseDay(day);
  const dow = (new Date(t).getUTCDay() + 6) % 7; // Monday = 0
  return isoDay(t - dow * DAY);
}

export function aggregateChart(
  rows: Row[],
  chart: Pick<CustomChart, "dataset" | "measure" | "groupBy">,
  range: { from: string; to: string },
  ctx: LabelCtx = {},
): ChartPoint[] {
  const ds = DATASETS[chart.dataset];
  const measure = ds.measures.find((m) => m.key === chart.measure) ?? ds.measures[0];
  const dim = ds.dimensions.find((d) => d.key === chart.groupBy) ?? ds.dimensions[0];

  if (dim.key === "time") {
    const grain = timeGrain(range.from, range.to);
    const totals = new Map<string, number>();
    // Every bucket in the range, so a quiet week shows as zero, not a gap.
    for (let t = parseDay(range.from); t <= parseDay(range.to); t += DAY) {
      totals.set(bucketOf(isoDay(t), grain), 0);
    }
    for (const r of rows) {
      const raw = str(r[ds.dateColumn]);
      const v = measure.value(r);
      if (!raw || v === null) continue;
      const b = bucketOf(raw.slice(0, 10), grain);
      if (totals.has(b)) totals.set(b, (totals.get(b) ?? 0) + v);
    }
    const series = [...totals.entries()].map(([label, value]) => ({ label, value }));
    // A month-grain range is long ("All time" starts in 2000): start at the
    // first month with data rather than drawing years of zeros.
    if (grain !== "month") return series;
    const first = series.findIndex((p) => p.value !== 0);
    return first <= 0 ? series : series.slice(first);
  }

  const totals = new Map<string, number>();
  for (const r of rows) {
    const v = measure.value(r);
    if (v === null) continue;
    const g = dim.value?.(r, ctx) ?? "Not set";
    totals.set(g, (totals.get(g) ?? 0) + v);
  }
  const sorted = [...totals.entries()]
    .filter(([, v]) => v !== 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([label, value]) => ({ label, value }));
  if (sorted.length <= MAX_SLICES) return sorted;
  const head = sorted.slice(0, MAX_SLICES - 1);
  const rest = sorted.slice(MAX_SLICES - 1).reduce((s, p) => s + p.value, 0);
  return [...head, { label: "Other", value: rest }];
}

/** Short x-axis label for a time bucket. */
export function formatBucket(day: string, grain: "day" | "week" | "month"): string {
  const d = new Date(`${day}T00:00:00Z`);
  if (grain === "month")
    return d.toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export type TableResult = {
  columns: Measure[];
  rows: Array<{ label: string; values: number[] }>;
  totals: number[];
  /** Time rows are date buckets, to format for display. */
  grain: "day" | "week" | "month" | null;
};

/** Most rows a category table lists before the rest become "Other". */
export const MAX_TABLE_ROWS = 50;

/** One row per group (or per time bucket), one column per measure. */
export function aggregateTable(
  rows: Row[],
  chart: Pick<CustomChart, "dataset" | "groupBy" | "columns" | "measure">,
  range: { from: string; to: string },
  ctx: LabelCtx = {},
): TableResult {
  const ds = DATASETS[chart.dataset];
  const keys = chart.columns.length ? chart.columns : [chart.measure];
  const columns = keys
    .map((k) => ds.measures.find((m) => m.key === k))
    .filter((m): m is Measure => !!m);
  const dim = ds.dimensions.find((d) => d.key === chart.groupBy) ?? ds.dimensions[0];
  const totals = columns.map(() => 0);
  const groups = new Map<string, number[]>();
  const isTime = dim.key === "time";
  const grain = isTime ? timeGrain(range.from, range.to) : null;
  if (grain) {
    for (let t = parseDay(range.from); t <= parseDay(range.to); t += DAY) {
      groups.set(
        bucketOf(isoDay(t), grain),
        columns.map(() => 0),
      );
    }
  }

  for (const r of rows) {
    let key: string;
    if (grain) {
      const raw = str(r[ds.dateColumn]);
      if (!raw) continue;
      key = bucketOf(raw.slice(0, 10), grain);
      if (!groups.has(key)) continue;
    } else {
      key = dim.value?.(r, ctx) ?? "Not set";
    }
    const values = columns.map((m) => m.value(r));
    if (values.every((v) => v === null)) continue;
    const acc = groups.get(key) ?? columns.map(() => 0);
    values.forEach((v, i) => {
      if (v === null) return;
      acc[i] += v;
      totals[i] += v;
    });
    groups.set(key, acc);
  }

  let out = [...groups.entries()].map(([label, values]) => ({ label, values }));
  if (grain) {
    // Newest first reads naturally in a table; drop the empty lead-in of a
    // very long range (same rule as the line chart).
    if (grain === "month") {
      const first = out.findIndex((r) => r.values.some((v) => v !== 0));
      if (first > 0) out = out.slice(first);
    }
    out.reverse();
  } else {
    out.sort((a, b) => b.values[0] - a.values[0] || a.label.localeCompare(b.label));
    if (out.length > MAX_TABLE_ROWS) {
      const rest = out.slice(MAX_TABLE_ROWS - 1);
      out = [
        ...out.slice(0, MAX_TABLE_ROWS - 1),
        {
          label: "Other",
          values: columns.map((_, i) => rest.reduce((s, r) => s + r.values[i], 0)),
        },
      ];
    }
  }
  return { columns, rows: out, totals, grain };
}
