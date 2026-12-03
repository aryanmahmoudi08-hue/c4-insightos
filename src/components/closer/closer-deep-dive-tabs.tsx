import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PhoneCall } from "lucide-react";
import {
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  LineChart,
  Line,
  RadarChart,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  Radar,
  Legend,
} from "recharts";
import { ObjectionInstrument } from "@/components/objection-instrument";
import { objectionCategoryBucket } from "@/lib/objection-taxonomy";
import { GlassTableShell, Pagination } from "@/components/glass-table";
import { EmptyState } from "@/components/empty-state";
import { ChartTooltip } from "@/components/chart-tooltip";
import {
  CLOSER_RADAR_COLORS,
  OBJECTION_STAGE_OPTIONS,
  OBJECTION_CATEGORY_OPTIONS,
} from "./closer-shared";
import type { CloserPageState } from "./use-closer-page";

/** Objection frequency, time-to-close trend and the scorecard tabs. */
export function CloserDeepDiveTabs({ p }: { p: CloserPageState }) {
  const {
    devBypass,
    objections,
    faqVideos,
    scorecardTablePage,
    setScorecardTablePage,
    scorecardTablePageCount,
    pagedScorecardCalls,
    scorecardTableTotal,
    objectionEntries,
    closerRadar,
    ClosingRadarTooltip,
    ttcTrend,
  } = p;
  return (
    <Tabs defaultValue="objections">
      <TabsList>
        <TabsTrigger value="objections">Objection frequency</TabsTrigger>
        <TabsTrigger value="ttc">Time-to-close trend</TabsTrigger>
        <TabsTrigger value="scorecard">Scorecard</TabsTrigger>
      </TabsList>

      <TabsContent value="objections">
        <ObjectionInstrument
          title="Most-logged objections · what's stopping closes"
          entries={objectionEntries}
          totalLogged={
            devBypass
              ? objectionEntries.reduce((s, e) => s + e.count, 0)
              : (objections?.length ?? 0)
          }
          resolvedTracked
          faqVideos={faqVideos}
          emptyLabel="No objections logged yet. Add them when logging calls (comma-separated) to feed content + script strategy."
        />
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="text-sm font-semibold">By call stage</div>
            <div className="mt-1 text-xs text-muted-foreground">
              Where in the call the objection came up
            </div>
            <div className="mt-3 space-y-1.5">
              {OBJECTION_STAGE_OPTIONS.map((s) => {
                const count = (objections ?? []).filter((o) => o.call_stage === s.value).length;
                if (!count) return null;
                return (
                  <div key={s.value} className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">{s.label}</span>
                    <span className="font-sans tabular-nums">{count}</span>
                  </div>
                );
              })}
              {(objections ?? []).every((o) => !o.call_stage) && (
                <div className="text-xs text-muted-foreground">No call-stage data logged yet.</div>
              )}
            </div>
          </div>
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="text-sm font-semibold">By category</div>
            <div className="mt-1 text-xs text-muted-foreground">Multi-choice objection type</div>
            <div className="mt-3 space-y-1.5">
              {OBJECTION_CATEGORY_OPTIONS.map((c) => {
                // Rolls legacy category values (e.g. "price" — retired
                // when the taxonomy synced to "money") into their
                // canonical bucket, so historical rows still count
                // toward a real total instead of vanishing.
                const count = (objections ?? []).filter(
                  (o) => objectionCategoryBucket(o.category) === c.value,
                ).length;
                if (!count) return null;
                return (
                  <div key={c.value} className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">{c.label}</span>
                    <span className="font-sans tabular-nums">{count}</span>
                  </div>
                );
              })}
              {(objections ?? []).every((o) => !o.category) && (
                <div className="text-xs text-muted-foreground">No category data logged yet.</div>
              )}
            </div>
          </div>
        </div>
      </TabsContent>

      <TabsContent value="ttc">
        <div className="rounded-lg border border-border bg-card p-4">
          <div className="mb-2">
            <div className="text-sm font-semibold">Time-to-close trend (avg minutes per call)</div>
            <div className="text-xs text-muted-foreground">
              Shorter ≠ better. Watch for spikes when scripts/offers change.
            </div>
          </div>
          {ttcTrend.length === 0 ? (
            <div className="p-10 text-center text-sm text-muted-foreground">
              Log time-to-close on each call to see the trend.
            </div>
          ) : (
            <div className="h-[280px]">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={ttcTrend} margin={{ left: 8, right: 16, top: 8 }}>
                  <CartesianGrid stroke="var(--border)" />
                  <XAxis dataKey="date" stroke="var(--muted-foreground)" fontSize={11} />
                  <YAxis stroke="var(--muted-foreground)" fontSize={11} />
                  <Tooltip content={<ChartTooltip />} />
                  <Line
                    type="monotone"
                    dataKey="avgMin"
                    stroke="var(--chart-2)"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </TabsContent>

      {/* Closer Scorecard — mirrors src/components/activity-module.tsx's
              Setter Scorecard tab (same RadarChart config, same normalized
              0-100 axes, same up-to-5-reps legend, same detail table right
              underneath), adapted to the closer funnel: Show → Qual → Offer
              → Close instead of Sets/Show/Close/Qual. */}
      <TabsContent value="scorecard">
        <div className="rounded-lg border border-border bg-card p-4">
          <div className="mb-3">
            <div className="text-sm font-semibold">
              Closer scorecard · Close Rate / Cash Collected / Revenue / Offer→Close / Calls on
              Calendar / Closes
            </div>
            <div className="text-xs text-muted-foreground">
              Normalized 0–100. Close Rate and Offer → Close Rate are real percentages already on
              that scale; Cash Collected, Revenue Generated, Calls on Calendar, and # of Closes are
              scaled relative to the top closer in range (same method the Setter Scorecard uses for
              Sets) since dollars and counts can't be compared directly against percentages. Hover a
              point for the real underlying value.
            </div>
          </div>
          {closerRadar.names.length === 0 ? (
            <div className="p-10 text-center text-sm text-muted-foreground">
              No booked calls in this date range yet.
            </div>
          ) : (
            <div className="h-80">
              <ResponsiveContainer width="100%" height="100%">
                <RadarChart data={closerRadar.rows}>
                  <PolarGrid stroke="var(--border)" />
                  <PolarAngleAxis dataKey="axis" stroke="var(--muted-foreground)" fontSize={11} />
                  <PolarRadiusAxis
                    stroke="var(--muted-foreground)"
                    fontSize={9}
                    angle={30}
                    domain={[0, 100]}
                  />
                  {closerRadar.names.slice(0, 5).map((name, i) => (
                    <Radar
                      key={name}
                      name={name}
                      dataKey={name}
                      stroke={CLOSER_RADAR_COLORS[i]}
                      fill={CLOSER_RADAR_COLORS[i]}
                      fillOpacity={0.25}
                    />
                  ))}
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Tooltip content={<ClosingRadarTooltip />} />
                </RadarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="mt-4" id="closer-scorecard-input" />
        <GlassTableShell
          toolbar={
            <div className="text-2xs uppercase tracking-wider text-muted-foreground font-semibold">
              Closer Scorecard Input · {scorecardTableTotal} rows
            </div>
          }
          footer={
            scorecardTableTotal > 0 ? (
              <Pagination
                page={scorecardTablePage}
                pageCount={scorecardTablePageCount}
                onPage={setScorecardTablePage}
                total={scorecardTableTotal}
                pageSize={25}
              />
            ) : undefined
          }
        >
          <table className="w-full text-sm">
            <thead className="sticky-thead bg-muted/40 text-2xs uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="text-left p-2.5">Closer</th>
                <th className="text-left p-2.5">Date</th>
                <th className="text-left p-2.5">Source</th>
                <th className="text-center p-2.5">Showed</th>
                <th className="text-center p-2.5">Offer</th>
                <th className="text-center p-2.5">Closed</th>
                <th className="text-center p-2.5">Recovered</th>
                <th className="text-right p-2.5 font-sans tabular-nums">Cash</th>
                <th className="text-right p-2.5 font-sans tabular-nums">Revenue</th>
                <th className="text-right p-2.5 font-sans tabular-nums">Deposit</th>
                <th className="text-left p-2.5">Notes</th>
              </tr>
            </thead>
            <tbody>
              {pagedScorecardCalls.map((c) => (
                <tr key={c.id} className="border-t border-border/70 hover:bg-muted/20">
                  <td className="p-2.5 font-medium">{c.closer_name || "—"}</td>
                  <td className="p-2.5 text-xs text-muted-foreground">
                    {c.scheduled_for ? new Date(c.scheduled_for).toLocaleDateString() : "—"}
                  </td>
                  <td className="p-2.5 text-xs">{c.source_platform || "—"}</td>
                  <td className="p-2.5 text-center font-mono text-xs">
                    {c.showed ? "TRUE" : "FALSE"}
                  </td>
                  <td className="p-2.5 text-center font-mono text-xs">
                    {c.offer_made ? "TRUE" : "FALSE"}
                  </td>
                  <td className="p-2.5 text-center font-mono text-xs">
                    {c.closed || c.status === "closed" ? "TRUE" : "FALSE"}
                  </td>
                  <td className="p-2.5 text-center font-mono text-xs">
                    {c.recovered_from_call_id ? "TRUE" : "FALSE"}
                  </td>
                  <td className="p-2.5 text-right font-sans tabular-nums text-[color:var(--color-success)]">
                    {c.cash_collected_cents
                      ? "$" + (c.cash_collected_cents / 100).toLocaleString()
                      : "—"}
                  </td>
                  <td className="p-2.5 text-right font-sans tabular-nums">
                    {c.contract_value_cents
                      ? "$" + (c.contract_value_cents / 100).toLocaleString()
                      : "—"}
                  </td>
                  <td className="p-2.5 text-right font-sans tabular-nums">
                    {c.deposit_cents ? "$" + (c.deposit_cents / 100).toLocaleString() : "—"}
                  </td>
                  <td className="p-2.5 text-xs text-muted-foreground max-w-[240px] truncate">
                    {c.call_summary || "—"}
                  </td>
                </tr>
              ))}
              {scorecardTableTotal === 0 && (
                <tr>
                  <td colSpan={11}>
                    <EmptyState
                      icon={<PhoneCall className="h-4 w-4" />}
                      title="No calls in this date range"
                      description="Log your first call."
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </GlassTableShell>
      </TabsContent>
    </Tabs>
  );
}
