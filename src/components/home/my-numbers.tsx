import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { BadgeCheck, Info, UserX } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { useRole } from "@/hooks/use-role";
import { useMoney } from "@/hooks/use-money";
import { useDisplayTimezone } from "@/hooks/use-display-timezone";
import { myNumbersFn } from "@/lib/my-numbers.functions";
import { localDate } from "@/lib/period-leaderboard";
import { dayKeyLabel, runningMoneyTotals } from "@/lib/money-running-totals";
import { mockMyNumbers } from "@/lib/dev-mock-data";
import { MY_PERIODS, periodRange, type MyPeriod, type RepKind } from "@/lib/my-numbers";

const KIND_LABEL: Record<RepKind, string> = {
  closer: "Closer",
  setter: "DM Setter",
  dialer: "Inbound Dialer",
};
const REP_ROLES = new Set(["closer", "setter", "inbound_dialer"]);
const fmt = (n: number) => new Intl.NumberFormat("en-US").format(n);

/**
 * Home "Your numbers": the signed-in rep's own cash collected, revenue
 * generated, commission and counts. Renders nothing for someone who isn't a
 * rep and isn't on the team roster.
 */
export function MyNumbers({ previewKind }: { previewKind?: RepKind | null }) {
  const { devBypass } = useAuth();
  const { role, isAdmin } = useRole();
  const money = useMoney();
  const { timezone } = useDisplayTimezone();
  const [period, setPeriod] = useState<MyPeriod>("month");
  const today = localDate(new Date().toISOString(), timezone);
  const { from, to } = periodRange(period, today);
  const fetchMine = useServerFn(myNumbersFn);

  const { data, isError } = useQuery({
    queryKey: ["my-numbers", from, to, timezone, devBypass, previewKind],
    staleTime: 60_000,
    queryFn: async () => {
      if (devBypass) {
        return previewKind
          ? {
              status: "ok" as const,
              matchedBy: "account" as const,
              numbers: mockMyNumbers(previewKind, from, to),
            }
          : { status: "not_on_roster" as const };
      }
      return fetchMine({ data: { from, to, timeZone: timezone } });
    },
  });

  // Not a rep and not on the roster: nothing of theirs to show.
  if (data?.status === "not_on_roster") {
    if (!REP_ROLES.has(role ?? "")) return null;
    return (
      <div className="flex items-start gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm">
        <UserX className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <div>
          <div className="font-medium">Your numbers can't be found yet</div>
          <div className="text-xs text-muted-foreground">
            Your login isn't linked to a name on the team roster, so there's no way to tell which
            calls and reports are yours. Ask an admin to add you to the roster with the name you use
            on your reports.
          </div>
        </div>
      </div>
    );
  }

  const n = data?.status === "ok" ? data.numbers : null;
  const running = n ? runningMoneyTotals(n.daily) : [];
  const showChart = running.length > 1;
  const isCloser = n?.kind === "closer";

  const tiles: { label: string; value: number | null; hint: string }[] = n
    ? [
        {
          label: isCloser ? "Calls booked" : "Sets",
          value: n.counts.booked,
          hint: isCloser ? "Calls on your calendar" : "From your EOD reports",
        },
        { label: "Showed", value: n.counts.showed, hint: "Leads who turned up" },
        { label: "Closed deals", value: n.counts.closes, hint: "Deals closed" },
        {
          label: "Payments",
          value: n.counts.payments,
          hint: "Real payments credited to you",
        },
        {
          label: "Applications",
          value: n.counts.applications,
          hint: "Full applications from your leads",
        },
        { label: "Dials", value: n.counts.dials, hint: "From your EOD reports" },
      ].filter((t) => t.value !== null)
    : [];

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold">Your numbers</h2>
          <p className="text-2xs text-muted-foreground">
            {n
              ? `${n.name} · ${KIND_LABEL[n.kind]} · ${period === "today" ? dayKeyLabel(from) : `${dayKeyLabel(from)} – ${dayKeyLabel(to)}`}`
              : "Loading…"}
          </p>
        </div>
        <div
          role="radiogroup"
          aria-label="Period"
          className="inline-flex rounded-lg border border-border p-0.5"
        >
          {MY_PERIODS.map((p) => {
            const on = p.key === period;
            return (
              <button
                key={p.key}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setPeriod(p.key)}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs transition-colors",
                  on
                    ? "bg-secondary font-medium text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      </div>

      {isError ? (
        <div className="px-4 py-8 text-center text-xs text-muted-foreground">
          Couldn't load your numbers. Refresh to try again.
        </div>
      ) : !n ? (
        <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]" aria-busy>
          <div className="h-36 animate-pulse rounded-lg bg-muted/40" />
          <div className="h-36 animate-pulse rounded-lg bg-muted/40" />
        </div>
      ) : (
        <>
          <div
            className={cn(
              "grid gap-5 p-4",
              showChart && "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]",
            )}
          >
            <div className={cn("space-y-4", !showChart && "max-w-xl")}>
              <div>
                <div className="text-2xs font-medium uppercase tracking-wider text-muted-foreground">
                  Cash collected
                </div>
                <div className="mt-1 text-4xl font-semibold tabular-nums tracking-tight">
                  {money(n.cashCents)}
                </div>
                {n.verified && (
                  <div className="mt-1 flex items-center gap-1 text-2xs text-muted-foreground">
                    <BadgeCheck className="h-3 w-3 text-[color:var(--color-success)]" />
                    {money(n.verified.cents)} verified by {fmt(n.verified.payments)} payment
                    {n.verified.payments === 1 ? "" : "s"}
                  </div>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg border border-border px-3 py-2">
                  <div className="text-2xs text-muted-foreground">Revenue generated</div>
                  <div className="mt-0.5 text-lg font-semibold tabular-nums">
                    {money(n.revenueCents)}
                  </div>
                </div>
                <div className="rounded-lg border border-accent/40 bg-accent/[0.07] px-3 py-2">
                  <div className="text-2xs text-muted-foreground">
                    Commission{n.commission ? ` · ${n.commission.pct}%` : ""}
                    {n.commission?.selfSet ? ` + ${n.commission.selfSet.pct}%` : ""}
                  </div>
                  {n.commission ? (
                    <div className="mt-0.5 text-lg font-semibold tabular-nums text-accent">
                      {money(n.commission.totalCents)}
                    </div>
                  ) : (
                    <div className="mt-1 text-2xs leading-snug text-muted-foreground">
                      No rate set for you or your role.{" "}
                      {isAdmin ? (
                        <Link to="/settings" className="text-accent hover:underline">
                          Set it in Settings
                        </Link>
                      ) : (
                        "Ask an admin to set it."
                      )}
                    </div>
                  )}
                </div>
              </div>
              {n.commission && (
                <p className="text-3xs leading-snug text-muted-foreground">
                  {n.commission.pct}%{n.commission.ownRate ? " (your rate)" : ""} of the cash on
                  your {isCloser ? "call reports" : "EOD reports"}
                  {n.commission.selfSet
                    ? `, plus the ${n.commission.selfSet.pct}% setter share on ${money(n.commission.selfSet.cashCents)} from calls you set yourself`
                    : ""}
                  . Same as your own page.
                </p>
              )}
            </div>

            {showChart && (
              <div className="min-w-0">
                <div className="mb-1 flex items-center gap-3 text-2xs text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[color:var(--cash-series)]" />
                    Cash, running total
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[color:var(--revenue-series)]" />
                    Revenue, running total
                  </span>
                </div>
                <div className="h-44">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={running} margin={{ top: 6, right: 6, bottom: 0, left: 0 }}>
                      <defs>
                        <linearGradient id="my-cash-fill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="var(--cash-series)" stopOpacity={0.35} />
                          <stop offset="100%" stopColor="var(--cash-series)" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <XAxis
                        dataKey="d"
                        tickFormatter={dayKeyLabel}
                        interval={0}
                        padding={{ left: 14, right: 14 }}
                        ticks={[running[0].d, running[running.length - 1].d]}
                        tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis hide domain={[0, "auto"]} />
                      <Tooltip
                        cursor={{ stroke: "var(--border)" }}
                        contentStyle={{
                          background: "var(--popover)",
                          border: "1px solid var(--border)",
                          borderRadius: 8,
                          fontSize: 12,
                        }}
                        labelFormatter={(d) => dayKeyLabel(String(d))}
                        formatter={(v, key) => [
                          money(Number(v)),
                          key === "cashToDate" ? "Cash so far" : "Revenue so far",
                        ]}
                      />
                      <Area
                        type="monotoneX"
                        dataKey="revenueToDate"
                        stroke="var(--revenue-series)"
                        strokeWidth={1.5}
                        strokeDasharray="4 3"
                        fill="none"
                        isAnimationActive={false}
                      />
                      <Area
                        type="monotoneX"
                        dataKey="cashToDate"
                        stroke="var(--cash-series)"
                        strokeWidth={2}
                        fill="url(#my-cash-fill)"
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-px border-t border-border bg-border">
            {tiles.map((t) => (
              <div key={t.label} className="min-w-[8.5rem] flex-1 bg-card px-4 py-3" title={t.hint}>
                <div className="text-2xs text-muted-foreground">{t.label}</div>
                <div className="mt-0.5 text-xl font-semibold tabular-nums">{fmt(t.value!)}</div>
              </div>
            ))}
          </div>

          {(data?.status === "ok" && data.matchedBy === "name") || n.fxIncomplete ? (
            <div className="flex items-start gap-2 border-t border-border px-4 py-2 text-3xs text-muted-foreground">
              <Info className="mt-px h-3 w-3 shrink-0" />
              <span>
                {data?.status === "ok" &&
                  data.matchedBy === "name" &&
                  `Matched to "${n.name}" on the team roster by name. Ask an admin to link your login to that roster entry so it's exact. `}
                {n.fxIncomplete &&
                  "Some non-USD amounts are left out: no exchange rate for that day."}
              </span>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
