import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ValueFormat, formatShortDate, formatValue } from "@/lib/content-dash/format";

export interface Series {
  key: string;
  label: string;
  color: string;
}

interface TimeChartProps {
  data: object[];
  series: Series[];
  kind?: "area" | "line" | "bar";
  format?: ValueFormat;
  height?: number;
  /** Bars stack when there are several series. */
  stacked?: boolean;
}

const GRID = "#1e293d";
const AXIS = "#9aa5b8";

interface TipItem {
  dataKey?: string | number;
  value?: number;
  color?: string;
}

function Tip({
  active,
  payload,
  label,
  series,
  format,
}: {
  active?: boolean;
  payload?: TipItem[];
  label?: string;
  series: Series[];
  format: ValueFormat;
}) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="min-w-[150px] rounded-lg border border-border bg-popover px-3 py-2 shadow-[0_16px_40px_-12px_rgb(1_3_12_/_0.65)]">
      <p className="text-xs text-muted-foreground">{formatShortDate(String(label ?? ""))}</p>
      <ul className="mt-1 space-y-0.5">
        {series.map((s) => {
          const item = payload.find((p) => p.dataKey === s.key);
          if (!item) return null;
          return (
            <li key={s.key} className="flex items-center justify-between gap-4 text-xs">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: s.color }} />
                {s.label}
              </span>
              <span className="font-medium tabular-nums text-foreground">
                {formatValue(Number(item.value ?? 0), format)}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function Legend({ series }: { series: Series[] }) {
  if (series.length < 2) return null;
  return (
    <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1">
      {series.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: s.color }} />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

export default function TimeChart({
  data,
  series,
  kind = "area",
  format = "compact",
  height = 220,
  stacked = false,
}: TimeChartProps) {
  if (data.length === 0) {
    return (
      <div
        className="flex items-center justify-center text-sm text-muted-foreground"
        style={{ height }}
      >
        No data for this period.
      </div>
    );
  }
  const axes = (
    <>
      <CartesianGrid vertical={false} stroke={GRID} />
      <XAxis
        dataKey="date"
        tickFormatter={(v: string) => formatShortDate(v)}
        tick={{ fill: AXIS, fontSize: 11 }}
        axisLine={{ stroke: GRID }}
        tickLine={false}
        minTickGap={24}
      />
      <YAxis
        tick={{ fill: AXIS, fontSize: 11 }}
        axisLine={false}
        tickLine={false}
        width={48}
        tickFormatter={(v: number) => formatValue(v, format === "percent" ? "percent" : "compact")}
      />
      <Tooltip
        content={<Tip series={series} format={format} />}
        cursor={kind === "bar" ? { fill: "rgba(17,27,47,0.6)" } : { stroke: GRID }}
      />
    </>
  );

  return (
    <div>
      <Legend series={series} />
      <ResponsiveContainer width="100%" height={height}>
        {kind === "bar" ? (
          <BarChart
            data={data}
            margin={{ top: 4, right: 4, left: 0, bottom: 0 }}
            barCategoryGap={2}
          >
            {axes}
            {series.map((s, i) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                fill={s.color}
                stackId={stacked ? "a" : undefined}
                radius={!stacked || i === series.length - 1 ? [3, 3, 0, 0] : 0}
                maxBarSize={18}
              />
            ))}
          </BarChart>
        ) : kind === "line" ? (
          <LineChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
            {axes}
            {series.map((s) => (
              <Line
                key={s.key}
                type="monotone"
                dataKey={s.key}
                stroke={s.color}
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4, stroke: "#091121", strokeWidth: 2 }}
              />
            ))}
          </LineChart>
        ) : (
          <AreaChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
            {axes}
            {series.map((s) => (
              <Area
                key={s.key}
                type="monotone"
                dataKey={s.key}
                stroke={s.color}
                strokeWidth={2}
                fill={s.color}
                fillOpacity={series.length > 1 ? 0.06 : 0.12}
                dot={false}
                activeDot={{ r: 4, stroke: "#091121", strokeWidth: 2 }}
              />
            ))}
          </AreaChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}
