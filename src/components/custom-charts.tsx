/**
 * The charts an admin added to this page in Customize, plus the builder to
 * add one. Rendered once by the app shell under every page; each page only
 * shows its own charts (custom-charts.ts has the data side).
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  BarChart3,
  LineChart as LineIcon,
  Pencil,
  PieChart as PieIcon,
  Plus,
  X,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, useCurrentOrg } from "@/hooks/use-auth";
import { useCardLayout } from "@/hooks/use-card-layout";
import { useDateRange } from "@/hooks/use-date-range";
import { useMoney } from "@/hooks/use-money";
import { useRepRoster } from "@/hooks/use-rep-roster";
import { ChartTooltip } from "@/components/chart-tooltip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { pageKey } from "@/lib/card-layout";
import {
  DATASETS,
  DATASET_KEYS,
  aggregateChart,
  chartTypesFor,
  describeChart,
  formatBucket,
  normalizeChart,
  timeGrain,
  type ChartType,
  type CustomChart,
  type DatasetKey,
} from "@/lib/custom-charts";
import { mockCalls, mockClients, mockLeads, mockPayments } from "@/lib/dev-mock-data";
import { cn } from "@/lib/utils";

const COLORS = Array.from({ length: 8 }, (_, i) => `var(--chart-${i + 1})`);
const TYPE_ICON: Record<ChartType, typeof BarChart3> = {
  bar: BarChart3,
  pie: PieIcon,
  line: LineIcon,
};
const TYPE_LABEL: Record<ChartType, string> = { bar: "Bar", pie: "Pie", line: "Line" };

type Row = Record<string, unknown>;

const MOCKS: Record<DatasetKey, () => Row[]> = {
  leads: () => mockLeads() as unknown as Row[],
  payments: () => mockPayments() as unknown as Row[],
  calls: () => mockCalls() as unknown as Row[],
  clients: () => mockClients() as unknown as Row[],
};

/** The dataset's rows inside the page's date range. */
function useDatasetRows(dataset: DatasetKey) {
  const { data: org } = useCurrentOrg();
  const orgId = (org as { org_id?: string } | undefined)?.org_id;
  const { devBypass } = useAuth();
  const { range } = useDateRange();
  const ds = DATASETS[dataset];
  return useQuery({
    queryKey: ["custom-chart-rows", dataset, orgId, devBypass, range.from, range.to],
    enabled: !!orgId || devBypass,
    queryFn: async (): Promise<Row[]> => {
      if (devBypass) {
        return MOCKS[dataset]().filter((r) => {
          const d = typeof r[ds.dateColumn] === "string" ? (r[ds.dateColumn] as string) : "";
          const day = d.slice(0, 10);
          return day >= range.from && day <= range.to;
        });
      }
      const from = ds.dateOnly ? range.from : `${range.from}T00:00:00`;
      const to = ds.dateOnly ? range.to : `${range.to}T23:59:59`;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- some selected columns are ahead of the generated types
      const { data, error } = await (supabase as any)
        .from(ds.table)
        .select(ds.select)
        .eq("org_id", orgId!)
        .gte(ds.dateColumn, from)
        .lte(ds.dateColumn, to)
        .limit(5000);
      if (error) throw error;
      return (data ?? []) as Row[];
    },
  });
}

function ChartBody({ chart, height = 220 }: { chart: CustomChart; height?: number }) {
  const { range } = useDateRange();
  const { data: org } = useCurrentOrg();
  const orgId = (org as { org_id?: string } | undefined)?.org_id;
  const { devBypass } = useAuth();
  const roster = useRepRoster(orgId, devBypass);
  const money = useMoney();
  const rows = useDatasetRows(chart.dataset);
  const measure = DATASETS[chart.dataset].measures.find((m) => m.key === chart.measure);
  const fmt = (v: number) => (measure?.money ? money(v) : v.toLocaleString("en-US"));
  const grain = timeGrain(range.from, range.to);

  const points = useMemo(
    () =>
      aggregateChart(rows.data ?? [], chart, range, {
        memberName: (id) => roster.nameOf(id),
      }),
    [rows.data, chart, range, roster],
  );

  if (rows.isLoading)
    return <div className="animate-pulse rounded-md bg-muted/40" style={{ height }} />;
  if (rows.isError)
    return (
      <div className="grid place-items-center text-xs text-muted-foreground" style={{ height }}>
        Couldn't load {DATASETS[chart.dataset].label.toLowerCase()}.
      </div>
    );
  const empty = points.every((p) => p.value === 0);
  if (empty)
    return (
      <div className="grid place-items-center text-xs text-muted-foreground" style={{ height }}>
        Nothing in this date range yet.
      </div>
    );

  const tooltip = (
    <Tooltip
      cursor={{ fill: "color-mix(in oklch, var(--foreground) 6%, transparent)" }}
      content={
        <ChartTooltip
          formatter={(v: number) => [fmt(v), measure?.label ?? ""]}
          labelFormatter={(l: string) => (chart.groupBy === "time" ? formatBucket(l, grain) : l)}
        />
      }
    />
  );
  const axis = {
    stroke: "var(--muted-foreground)",
    fontSize: 11,
    tickLine: false,
    axisLine: false,
  };
  const yTick = (v: number) =>
    measure?.money
      ? money(v).replace(/\.00$/, "")
      : Number.isInteger(v)
        ? v.toLocaleString("en-US")
        : "";

  if (chart.type === "pie") {
    const total = points.reduce((s, p) => s + p.value, 0);
    return (
      <div className="flex items-center gap-4" style={{ height }}>
        <div className="h-full min-w-0 flex-1">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={points}
                dataKey="value"
                nameKey="label"
                innerRadius="55%"
                outerRadius="90%"
                paddingAngle={1}
                stroke="var(--card)"
                isAnimationActive={false}
              >
                {points.map((p, i) => (
                  <Cell key={p.label} fill={COLORS[i % COLORS.length]} />
                ))}
              </Pie>
              {tooltip}
            </PieChart>
          </ResponsiveContainer>
        </div>
        <ul className="w-[45%] space-y-1.5 text-xs">
          {points.map((p, i) => (
            <li key={p.label} className="flex items-center gap-2">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-sm"
                style={{ background: COLORS[i % COLORS.length] }}
              />
              <span className="min-w-0 flex-1 truncate">{p.label}</span>
              <span className="tabular-nums text-muted-foreground">
                {Math.round((p.value / total) * 100)}%
              </span>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const data = points.map((p) => ({
    ...p,
    tick: chart.groupBy === "time" ? formatBucket(p.label, grain) : p.label,
  }));
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        {chart.type === "line" ? (
          <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
            <XAxis
              dataKey="label"
              tickFormatter={(l: string) => formatBucket(l, grain)}
              {...axis}
              minTickGap={16}
            />
            <YAxis tickFormatter={yTick} width={56} {...axis} />
            {tooltip}
            <Line
              type="monotone"
              dataKey="value"
              stroke="var(--chart-1)"
              strokeWidth={2}
              dot={false}
              isAnimationActive={false}
            />
          </LineChart>
        ) : (
          <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
            <XAxis
              dataKey="label"
              tickFormatter={(l: string) => (chart.groupBy === "time" ? formatBucket(l, grain) : l)}
              interval={chart.groupBy === "time" ? "preserveStartEnd" : 0}
              minTickGap={chart.groupBy === "time" ? 16 : 0}
              {...axis}
            />
            <YAxis tickFormatter={yTick} width={56} {...axis} />
            {tooltip}
            <Bar dataKey="value" radius={[3, 3, 0, 0]} isAnimationActive={false}>
              {data.map((p, i) => (
                <Cell
                  key={p.label}
                  fill={chart.groupBy === "time" ? "var(--chart-1)" : COLORS[i % COLORS.length]}
                />
              ))}
            </Bar>
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

function newChart(page: string): CustomChart {
  return normalizeChart({
    id: `chart-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    page,
    title: "",
    type: "bar",
    dataset: "payments",
    measure: "cash",
    groupBy: "processor",
  });
}

function ChartBuilder({
  initial,
  isNew,
  onClose,
  onSave,
}: {
  initial: CustomChart;
  isNew: boolean;
  onClose: () => void;
  onSave: (c: CustomChart) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const ds = DATASETS[draft.dataset];
  const set = (patch: Partial<CustomChart>) => setDraft((d) => normalizeChart({ ...d, ...patch }));

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{isNew ? "Add a chart" : "Edit chart"}</DialogTitle>
          <DialogDescription>
            Pick the data and how to split it. It follows this page's date range, and everyone on
            the team sees it.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="chart-data">Data</Label>
            <Select value={draft.dataset} onValueChange={(v) => set({ dataset: v as DatasetKey })}>
              <SelectTrigger id="chart-data">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DATASET_KEYS.map((k) => (
                  <SelectItem key={k} value={k}>
                    {DATASETS[k].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="chart-measure">Measure</Label>
            <Select value={draft.measure} onValueChange={(v) => set({ measure: v })}>
              <SelectTrigger id="chart-measure">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ds.measures.map((m) => (
                  <SelectItem key={m.key} value={m.key}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="chart-split">Split by</Label>
            <Select value={draft.groupBy} onValueChange={(v) => set({ groupBy: v })}>
              <SelectTrigger id="chart-split">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ds.dimensions.map((d) => (
                  <SelectItem key={d.key} value={d.key}>
                    {d.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Chart</Label>
            <div className="flex gap-1.5" role="radiogroup" aria-label="Chart type">
              {chartTypesFor(draft.groupBy).map((t) => {
                const Icon = TYPE_ICON[t];
                const on = draft.type === t;
                return (
                  <button
                    key={t}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => set({ type: t })}
                    className={cn(
                      "inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-md border text-sm transition-colors",
                      on
                        ? "border-foreground/40 bg-muted text-foreground"
                        : "border-border text-muted-foreground hover:bg-muted/60",
                    )}
                  >
                    <Icon className="h-4 w-4" />
                    {TYPE_LABEL[t]}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="chart-title">Title</Label>
            <Input
              id="chart-title"
              value={draft.title}
              maxLength={120}
              placeholder={describeChart(draft)}
              onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
            />
          </div>
        </div>

        <div className="rounded-lg border border-border bg-card p-3">
          <div className="mb-2 text-xs font-medium text-muted-foreground">Preview</div>
          <ChartBody chart={draft} height={200} />
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              onSave({ ...draft, title: draft.title.trim() });
              onClose();
            }}
          >
            {isNew ? "Add chart" : "Save chart"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CustomCharts() {
  const cardLayout = useCardLayout();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [editing, setEditing] = useState<CustomChart | null>(null);
  if (!cardLayout) return null;
  const page = pageKey(pathname);
  const charts = cardLayout.layout.charts.filter((c) => c.page === page);
  const { customizing } = cardLayout;
  if (charts.length === 0 && !customizing) return null;

  return (
    <section className="px-4 pb-10 md:px-6" aria-label="Your charts">
      <div className="grid gap-4 lg:grid-cols-2">
        {charts.map((c) => (
          <div key={c.id} className="metric-card p-4">
            <div className="mb-3 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{c.title || describeChart(c)}</div>
                {c.title && (
                  <div className="truncate text-xs text-muted-foreground">{describeChart(c)}</div>
                )}
              </div>
              {customizing && (
                <div className="flex shrink-0 gap-1">
                  <button
                    type="button"
                    aria-label="Edit chart"
                    onClick={() => setEditing(c)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border hover:bg-muted"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Remove chart"
                    onClick={() => cardLayout.removeChart(c.id)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border hover:bg-muted"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
            <ChartBody chart={c} />
          </div>
        ))}
        {customizing && (
          <button
            type="button"
            onClick={() => setEditing(newChart(page))}
            className="flex min-h-[120px] flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-border text-sm text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
          >
            <Plus className="h-5 w-5" />
            Add a chart
          </button>
        )}
      </div>
      {editing && (
        <ChartBuilder
          initial={editing}
          isNew={!charts.some((c) => c.id === editing.id)}
          onClose={() => setEditing(null)}
          onSave={cardLayout.saveChart}
        />
      )}
    </section>
  );
}
