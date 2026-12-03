import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { MetricDetailPanel } from "@/components/metric-detail-panel";
import type { ActivityModuleState } from "./use-activity-module";

/** The inbound dialer's Speed to Lead panel (assignment to first attempt). */
export function DialerSpeedToLead({ p }: { p: ActivityModuleState }) {
  const {
    range,
    speedWeekday,
    setSpeedWeekday,
    speedTimeWindow,
    setSpeedTimeWindow,
    speedRep,
    setSpeedRep,
    speedCampaign,
    setSpeedCampaign,
    speedSlaSelected,
    setSpeedSlaSelected,
    isDialer,
    speedRepOptions,
    loggedAlertKeys,
    logAlert,
    speedCampaignOptions,
    speedSummary,
    operationalSpeedQueue,
    contacted,
  } = p;
  return (
    <>
      {isDialer && (
        <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <div className="text-3xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                Inbound response intelligence
              </div>
              <div className="mt-1 text-base font-semibold">Speed to Lead</div>
            </div>
            <span className="text-3xs text-muted-foreground">Assignment → first attempt</span>
          </div>
          {speedSummary.contacted ? (
            <>
              {/* SLA hero row (§14) — same underlying data as the tile grid
                    below, presented as the executive-level "are we fast
                    enough" read: current speed, SLA compliance against the
                    5-minute target, how many leads are in/out of it, and a
                    status read at a glance. No new metrics, no decoration
                    that doesn't carry data. */}
              {(() => {
                const withinFive = speedSummary.within[5];
                const contacted = speedSummary.contacted;
                const slaPct = contacted ? (withinFive / contacted) * 100 : null;
                const outsideFive = contacted - withinFive;
                const status =
                  slaPct == null
                    ? { label: "No data", tone: "text-muted-foreground" }
                    : slaPct >= 70
                      ? { label: "On pace", tone: "text-[color:var(--color-success)]" }
                      : slaPct >= 40
                        ? { label: "Needs attention", tone: "text-amber-400" }
                        : { label: "Falling behind", tone: "text-destructive" };
                return (
                  <div className="mb-4 grid grid-cols-1 gap-3 rounded-xl border border-border/70 bg-background/40 p-3 sm:grid-cols-4">
                    <div>
                      <div className="text-3xs uppercase tracking-wider text-muted-foreground">
                        Median Response
                      </div>
                      <div className="mt-1 font-sans tabular-nums text-2xl font-semibold text-foreground">
                        {speedSummary.medianMinutes == null
                          ? "—"
                          : `${speedSummary.medianMinutes.toFixed(1)}m`}
                      </div>
                    </div>
                    <div>
                      <div className="text-3xs uppercase tracking-wider text-muted-foreground">
                        SLA Compliance · 5-min target
                      </div>
                      <div
                        className={`mt-1 font-sans tabular-nums text-2xl font-semibold ${status.tone}`}
                      >
                        {slaPct == null ? "—" : `${slaPct.toFixed(0)}%`}
                      </div>
                    </div>
                    <div>
                      <div className="text-3xs uppercase tracking-wider text-muted-foreground">
                        Within / Outside SLA
                      </div>
                      <div className="mt-1 font-sans tabular-nums text-2xl font-semibold text-foreground">
                        <button
                          type="button"
                          onClick={() => setSpeedSlaSelected("within")}
                          disabled={!withinFive}
                          className="text-[color:var(--color-success)] hover:underline disabled:no-underline disabled:opacity-60"
                        >
                          {withinFive}
                        </button>
                        <span className="text-muted-foreground"> / </span>
                        <button
                          type="button"
                          onClick={() => setSpeedSlaSelected("outside")}
                          disabled={!outsideFive}
                          className="text-destructive hover:underline disabled:no-underline disabled:opacity-60"
                        >
                          {outsideFive}
                        </button>
                      </div>
                    </div>
                    <div className="flex flex-col justify-center">
                      <div className="text-3xs uppercase tracking-wider text-muted-foreground">
                        Status
                      </div>
                      <div
                        className={`mt-1 inline-flex w-fit items-center gap-1.5 rounded-full border border-current/30 px-2 py-1 text-xs font-semibold ${status.tone}`}
                      >
                        <span className="h-1.5 w-1.5 rounded-full bg-current" />
                        {status.label}
                      </div>
                    </div>
                  </div>
                );
              })()}
              <div className="mb-3 flex flex-wrap gap-2">
                <Select value={speedRep} onValueChange={setSpeedRep}>
                  <SelectTrigger className="w-[150px]">
                    <SelectValue placeholder="Rep" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Reps</SelectItem>
                    {speedRepOptions.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={speedCampaign} onValueChange={setSpeedCampaign}>
                  <SelectTrigger className="w-[150px]">
                    <SelectValue placeholder="Campaign" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Campaigns</SelectItem>
                    {speedCampaignOptions.map((c) => (
                      <SelectItem key={c} value={c}>
                        {c}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={speedWeekday} onValueChange={setSpeedWeekday}>
                  <SelectTrigger className="w-[150px]">
                    <SelectValue placeholder="Day of week" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All weekdays</SelectItem>
                    <SelectItem value="0">Sunday</SelectItem>
                    <SelectItem value="1">Monday</SelectItem>
                    <SelectItem value="2">Tuesday</SelectItem>
                    <SelectItem value="3">Wednesday</SelectItem>
                    <SelectItem value="4">Thursday</SelectItem>
                    <SelectItem value="5">Friday</SelectItem>
                    <SelectItem value="6">Saturday</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={speedTimeWindow} onValueChange={setSpeedTimeWindow}>
                  <SelectTrigger className="w-[150px]">
                    <SelectValue placeholder="Time of day" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All times</SelectItem>
                    <SelectItem value="0-11">Morning</SelectItem>
                    <SelectItem value="12-16">Afternoon</SelectItem>
                    <SelectItem value="17-23">Evening</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  [
                    "Median",
                    speedSummary.medianMinutes == null
                      ? "—"
                      : `${speedSummary.medianMinutes.toFixed(1)} min`,
                  ],
                  [
                    "Average",
                    speedSummary.averageMinutes == null
                      ? "—"
                      : `${speedSummary.averageMinutes.toFixed(1)} min`,
                  ],
                  ["Within 5 min", `${speedSummary.within[5]} / ${speedSummary.contacted}`],
                  [
                    "Fastest",
                    speedSummary.fastestMinutes == null
                      ? "—"
                      : `${speedSummary.fastestMinutes.toFixed(1)} min`,
                  ],
                  [
                    "Slowest",
                    speedSummary.slowestMinutes == null
                      ? "—"
                      : `${speedSummary.slowestMinutes.toFixed(1)} min`,
                  ],
                  ["Uncontacted", String(speedSummary.uncontacted)],
                ].map(([label, value]) => (
                  <div
                    key={label}
                    className="rounded-xl border border-border/70 bg-background/40 p-3"
                  >
                    <div className="text-3xs uppercase tracking-wider text-muted-foreground">
                      {label}
                    </div>
                    <div className="mt-2 font-sans tabular-nums text-xl font-semibold text-spectrum-cold">
                      {value}
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-3 lg:grid-cols-6">
                {[
                  ["<1 min", speedSummary.buckets.underOneMinute],
                  ["<5 min", speedSummary.buckets.underFiveMinutes],
                  ["<15 min", speedSummary.buckets.underFifteenMinutes],
                  ["<30 min", speedSummary.buckets.underThirtyMinutes],
                  ["<1 hour", speedSummary.buckets.underOneHour],
                  [">1 hour", speedSummary.buckets.overOneHour],
                ].map(([label, value]) => (
                  <div
                    key={label}
                    className="rounded-lg border border-border/70 bg-background/30 px-2 py-2"
                  >
                    <div className="text-3xs uppercase tracking-wider text-muted-foreground">
                      {label}
                    </div>
                    <div className="mt-1 font-sans tabular-nums">{value}</div>
                  </div>
                ))}
              </div>
              <div className="mt-4 rounded-xl border border-border/70 bg-background/30 p-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold">Actionable 5-minute queue</div>
                    <div className="mt-1 text-3xs uppercase tracking-wider text-muted-foreground">
                      Verified lead-response events · delivery remains unavailable until a connector
                      is configured
                    </div>
                  </div>
                  <span className="text-3xs uppercase tracking-wider text-amber-300">
                    {operationalSpeedQueue.length} open
                  </span>
                </div>
                <div className="mt-3 overflow-x-auto">
                  {operationalSpeedQueue.length ? (
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border/70 text-left text-muted-foreground">
                          <th className="pb-2 pr-3">Lead</th>
                          <th className="pb-2 pr-3">Urgency</th>
                          <th className="pb-2 pr-3">Source</th>
                          <th className="pb-2 pr-3">Owner</th>
                          <th className="pb-2 pr-3">Action</th>
                          <th className="pb-2">InsightOS alert</th>
                        </tr>
                      </thead>
                      <tbody>
                        {operationalSpeedQueue.slice(0, 25).map((item) => {
                          const logged = item.notificationKey
                            ? loggedAlertKeys.has(item.notificationKey)
                            : false;
                          return (
                            <tr
                              key={item.notificationKey ?? `${item.leadId}-${item.status}`}
                              className="border-b border-border/40 last:border-0"
                            >
                              <td className="py-2 pr-3 font-sans tabular-nums">
                                {item.leadId ?? "Unavailable"}
                              </td>
                              <td className="py-2 pr-3 font-sans tabular-nums uppercase text-amber-300">
                                {item.status}
                              </td>
                              <td className="py-2 pr-3">{item.source ?? "Unavailable"}</td>
                              <td className="py-2 pr-3">{item.ownerId ?? "Owner unavailable"}</td>
                              <td className="py-2 pr-3">
                                {item.leadId ? (
                                  <a
                                    className="text-accent underline underline-offset-2"
                                    href={`/leads?leadId=${encodeURIComponent(item.leadId)}`}
                                  >
                                    Open lead
                                  </a>
                                ) : (
                                  "—"
                                )}
                              </td>
                              <td className="py-2">
                                {logged ? (
                                  <span className="text-3xs uppercase tracking-wider text-muted-foreground">
                                    Logged · Discord unavailable
                                  </span>
                                ) : (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-6 text-2xs"
                                    disabled={!item.notificationKey || logAlert.isPending}
                                    onClick={() => logAlert.mutate(item)}
                                  >
                                    Log alert
                                  </Button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  ) : (
                    <div className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                      No pending or breached eligible leads in this range.
                    </div>
                  )}
                </div>
              </div>
              <div className="mt-4 rounded-xl border border-border/70 bg-background/30 p-3">
                <div className="text-xs font-semibold">Observed segment performance</div>
                <div className="mt-1 text-3xs uppercase tracking-wider text-muted-foreground">
                  Correlation only · not a causal claim
                </div>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border/70 text-left text-muted-foreground">
                        <th className="pb-2 pr-3">Metric</th>
                        <th className="pb-2 pr-3">&lt;5 min</th>
                        <th className="pb-2">30+ min</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[
                        [
                          "Connection rate",
                          speedSummary.comparison.underFive.connectionRate,
                          speedSummary.comparison.thirtyPlus.connectionRate,
                        ],
                        [
                          "Qualified convo rate",
                          speedSummary.comparison.underFive.qualificationRate,
                          speedSummary.comparison.thirtyPlus.qualificationRate,
                        ],
                        [
                          "Set rate",
                          speedSummary.comparison.underFive.setRate,
                          speedSummary.comparison.thirtyPlus.setRate,
                        ],
                        [
                          "Booked-call rate",
                          speedSummary.comparison.underFive.bookedCallRate,
                          speedSummary.comparison.thirtyPlus.bookedCallRate,
                        ],
                        [
                          "Show rate",
                          speedSummary.comparison.underFive.showRate,
                          speedSummary.comparison.thirtyPlus.showRate,
                        ],
                        [
                          "Close rate",
                          speedSummary.comparison.underFive.closeRate,
                          speedSummary.comparison.thirtyPlus.closeRate,
                        ],
                      ].map(([label, fast, slow]) => (
                        <tr
                          key={label as string}
                          className="border-b border-border/40 last:border-0"
                        >
                          <td className="py-2 pr-3 text-muted-foreground">{label}</td>
                          <td className="py-2 pr-3 font-sans tabular-nums">
                            {fast == null ? "Unavailable" : `${(Number(fast) * 100).toFixed(1)}%`}
                          </td>
                          <td className="py-2 font-sans tabular-nums">
                            {slow == null ? "Unavailable" : `${(Number(slow) * 100).toFixed(1)}%`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-dashed border-border p-4 text-xs text-muted-foreground">
              Speed to Lead is unavailable until lead response events are connected.
            </div>
          )}
          <MetricDetailPanel
            open={speedSlaSelected != null}
            onOpenChange={(v) => !v && setSpeedSlaSelected(null)}
            title={
              speedSlaSelected === "within"
                ? "Within SLA (contacted in 5 min or less)"
                : "Outside SLA (contacted after 5 min)"
            }
            subtitle={`${range.from} → ${range.to} · assignment → first attempt`}
            columns={[
              { key: "lead", label: "Lead ID", render: (r) => String(r.leadId ?? "—") },
              { key: "rep", label: "Rep", render: (r) => String(r.repId ?? "Unassigned") },
              {
                key: "source",
                label: "Source",
                render: (r) => String(r.sourcePlatform ?? r.leadSource ?? "—"),
              },
              {
                key: "created",
                label: "Lead created",
                render: (r) => (r.leadCreatedAt ? new Date(r.leadCreatedAt).toLocaleString() : "—"),
              },
              {
                key: "minutes",
                label: "Minutes to first attempt",
                align: "right",
                render: (r) =>
                  r.minutesToAttempt == null ? "Not yet attempted" : r.minutesToAttempt.toFixed(1),
              },
            ]}
            rows={speedSummary.rows.filter((r) =>
              speedSlaSelected === "within"
                ? r.minutesToAttempt != null && r.minutesToAttempt <= 5
                : r.minutesToAttempt != null && r.minutesToAttempt > 5,
            )}
            rowKey={(r) => String(r.leadId)}
            cap={{
              status: "insufficient_data",
              sentence: "An SLA split, not a funnel stage — no prior-stage constraint to derive.",
            }}
            working={{
              status: "insufficient_data",
              sentence: "An SLA split, not a funnel stage — no prior-period comparison to derive.",
            }}
          />
        </div>
      )}
    </>
  );
}
