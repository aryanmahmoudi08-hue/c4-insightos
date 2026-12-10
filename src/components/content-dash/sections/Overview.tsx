import { Link } from "@tanstack/react-router";
import { useContext } from "react";
import { ChannelMeta, channelBySource } from "@/lib/content-dash/channels";
import {
  CashMetrics,
  CashReport,
  ChannelSummary,
  Compare,
  MetaReport,
  PlatformId,
  PlatformReport,
} from "@/lib/content-dash/types";
import {
  ValueFormat,
  formatCompactNumber,
  formatPercent,
  formatValue,
  truncate,
} from "@/lib/content-dash/format";
import { Delta } from "@/components/content-dash/ui/KpiCard";
import { HasPriorPeriod } from "@/components/content-dash/ui/prior-period";
import Panel from "@/components/content-dash/ui/Panel";
import TimeChart from "@/components/content-dash/ui/TimeChart";
import ChannelLogo from "@/components/content-dash/ui/ChannelLogo";

interface OverviewProps {
  /** The channels this workspace shows, in order. */
  channels: ChannelMeta[];
  loading: boolean;
  /** True when the workspace has no Windsor.ai key at all. */
  windsorMissing: boolean;
  reports: Partial<Record<PlatformId, PlatformReport>>;
  timeframe: string;
  /** Leads and cash from this workspace, for the organic-vs-paid comparison. */
  cash: CashReport | undefined;
  /** True when the social/ad numbers are sample data (Ascend numbers only sit next to them when they match). */
  socialSample: boolean;
}

type Live = { meta: ChannelMeta; summary: ChannelSummary; report: PlatformReport };

function addUp(live: Live[], pick: (s: ChannelSummary) => Compare): Compare {
  const parts = live.map((l) => pick(l.summary));
  const add = (k: "current" | "previous") =>
    parts.every((p) => p[k] === null) ? null : parts.reduce((s, p) => s + (p[k] ?? 0), 0);
  return { current: add("current"), previous: add("previous") };
}

function TotalCard({
  label,
  value,
  live,
  pick,
  format = "compact",
  hint,
}: {
  label: string;
  value: Compare;
  live: Live[];
  pick: (s: ChannelSummary) => number | null;
  format?: ValueFormat;
  hint?: string;
}) {
  const hasPrior = useContext(HasPriorPeriod);
  const segments = live
    .map((l) => ({ meta: l.meta, v: Math.max(pick(l.summary) ?? 0, 0) }))
    .filter((s) => s.v > 0);
  const total = segments.reduce((s, x) => s + x.v, 0);
  return (
    <div
      className="flex flex-col rounded-lg border border-border bg-card px-4 pb-3.5 pt-3.5"
      title={hint}
    >
      <div className="flex items-start justify-between gap-2.5">
        <span className="text-xs font-medium leading-snug text-muted-foreground">{label}</span>
        {value.previous !== null && <Delta value={value} />}
      </div>
      <p className="mt-2.5 text-[1.75rem] font-semibold leading-[1.1] tracking-[-0.02em] tabular-nums text-foreground">
        {formatValue(value.current, format)}
      </p>
      <p className="mt-1.5 text-2xs text-muted-foreground">
        {value.previous === null
          ? "Right now"
          : hasPrior
            ? `vs ${formatValue(value.previous, format)} prior`
            : "No earlier period"}
      </p>
      {total > 0 && (
        <div
          className="mt-3 flex h-1.5 w-full gap-[2px] overflow-hidden rounded-full"
          aria-label={`${label} by channel`}
        >
          {segments.map((s) => (
            <div
              key={s.meta.id}
              className="h-full first:rounded-l-full last:rounded-r-full"
              style={{ width: `${(s.v / total) * 100}%`, backgroundColor: s.meta.color }}
              title={`${s.meta.name}: ${formatValue(s.v, format)} (${formatPercent(s.v / total, 0)})`}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ChannelCard({ live }: { live: Live }) {
  const { meta, summary: s } = live;
  return (
    <a
      href={`#channel-${meta.id}`}
      className="group flex flex-col rounded-lg border border-border bg-card p-4 transition-colors hover:border-foreground/20"
    >
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-2 text-sm font-medium text-foreground">
          <ChannelLogo id={meta.id} size={18} />
          {meta.name}
        </span>
        <span className="text-xs text-muted-foreground group-hover:text-foreground">Open ↓</span>
      </div>
      <p className="mt-3 text-[1.75rem] font-semibold leading-[1.1] tracking-[-0.02em] tabular-nums text-foreground">
        {s.followers === null ? "—" : formatCompactNumber(s.followers)}
        <span className="ml-1.5 text-xs font-normal text-muted-foreground">
          {meta.followerNoun}
        </span>
      </p>
      <p className="mt-1.5 flex items-center gap-1.5 text-2xs text-muted-foreground">
        {s.newFollowers.current === null
          ? "New followers not tracked"
          : `+${formatCompactNumber(s.newFollowers.current)} new`}
        {s.newFollowers.current !== null && <Delta value={s.newFollowers} />}
      </p>
      <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-3 text-xs">
        <div>
          <dt className="text-muted-foreground">{s.viewsLabel}</dt>
          <dd className="mt-0.5 text-sm font-medium tabular-nums text-foreground">
            {formatValue(s.views.current, "compact")}
          </dd>
          <dd className="mt-1">
            <Delta value={s.views} />
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Engagement rate</dt>
          <dd className="mt-0.5 text-sm font-medium tabular-nums text-foreground">
            {formatValue(s.engagementRate.current, "percent")}
          </dd>
          <dd className="mt-1">
            <Delta value={s.engagementRate} pointsChange />
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Posts</dt>
          <dd className="mt-0.5 text-sm font-medium tabular-nums text-foreground">
            {formatValue(s.posts.current, "number")}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{s.viewsLabel} / post</dt>
          <dd className="mt-0.5 text-sm font-medium tabular-nums text-foreground">
            {formatValue(s.viewsPerPost.current, "compact")}
          </dd>
        </div>
      </dl>
      {s.topContent && (
        <div className="mt-4 border-t border-border pt-3 text-xs">
          <p className="text-muted-foreground">Top post</p>
          <p className="mt-0.5 text-foreground">{truncate(s.topContent.title, 60)}</p>
          <p className="mt-0.5 tabular-nums text-muted-foreground">
            {formatCompactNumber(s.topContent.views)} {s.viewsLabel.toLowerCase()}
          </p>
        </div>
      )}
    </a>
  );
}

function MetaCard({ report }: { report: MetaReport }) {
  const hasPrior = useContext(HasPriorPeriod);
  const t = report.totals;
  const top = report.summary.topContent;
  return (
    <a
      href="#channel-meta"
      className="group flex flex-col rounded-lg border border-border bg-card p-4 transition-colors hover:border-foreground/20"
    >
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-2 text-sm font-medium text-foreground">
          <ChannelLogo id="meta" size={18} />
          Meta Ads
          <span className="rounded-full border border-border px-1.5 py-px text-3xs font-medium text-muted-foreground">
            Paid
          </span>
        </span>
        <span className="text-xs text-muted-foreground group-hover:text-foreground">Open ↓</span>
      </div>
      <p className="mt-3 text-[1.75rem] font-semibold leading-[1.1] tracking-[-0.02em] tabular-nums text-foreground">
        {formatValue(t.spend.current, "moneyCompact")}
        <span className="ml-1.5 text-xs font-normal text-muted-foreground">spent</span>
      </p>
      <p className="mt-1.5 flex items-center gap-1.5 text-2xs text-muted-foreground">
        {hasPrior ? (
          <>
            vs {formatValue(t.spend.previous, "moneyCompact")} prior
            <Delta value={t.spend} />
          </>
        ) : (
          "No earlier period"
        )}
      </p>
      <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-3 text-xs">
        <div>
          <dt className="text-muted-foreground">Impressions</dt>
          <dd className="mt-0.5 text-sm font-medium tabular-nums text-foreground">
            {formatValue(t.impressions.current, "compact")}
          </dd>
          <dd className="mt-1">
            <Delta value={t.impressions} />
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Link CTR</dt>
          <dd className="mt-0.5 text-sm font-medium tabular-nums text-foreground">
            {formatValue(t.ctr.current, "percent")}
          </dd>
          <dd className="mt-1">
            <Delta value={t.ctr} pointsChange />
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Leads (Meta)</dt>
          <dd className="mt-0.5 text-sm font-medium tabular-nums text-foreground">
            {formatValue(t.leads.current, "number")}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Cost per lead</dt>
          <dd className="mt-0.5 text-sm font-medium tabular-nums text-foreground">
            {formatValue(t.costPerLead.current, "money")}
          </dd>
        </div>
      </dl>
      {top && (
        <div className="mt-4 border-t border-border pt-3 text-xs">
          <p className="text-muted-foreground">Top ad</p>
          <p className="mt-0.5 text-foreground">{truncate(top.title, 60)}</p>
          <p className="mt-0.5 tabular-nums text-muted-foreground">
            {formatCompactNumber(top.views)} impressions
          </p>
        </div>
      )}
    </a>
  );
}

/** Organic channels vs Meta Ads, side by side, with the leads and cash each brought in. */
function OrganicVsPaid({
  live,
  organic,
  meta,
  cash,
  sameSource,
}: {
  live: Live[];
  organic: ChannelMeta[];
  meta: MetaReport | undefined;
  cash: CashReport | undefined;
  sameSource: boolean;
}) {
  const organicViews = addUp(live, (s) => s.views).current;
  const organicClicks = addUp(live, (s) => s.linkClicks).current;
  const paidOn = meta?.status === "ok";
  const spend = paidOn ? meta.totals.spend.current : null;

  const sales = cash && sameSource ? cash : undefined;
  const sumRows = (pick: (kind: "organic" | "paid") => boolean) => {
    const out: CashMetrics = {
      leads: 0,
      applications: 0,
      booked: 0,
      showed: 0,
      offers: 0,
      closed: 0,
      cashCents: 0,
      revenueCents: 0,
    };
    for (const r of sales?.byPlatform ?? []) {
      const ch = channelBySource(r.platform);
      if (!ch || !pick(ch.kind)) continue;
      for (const k of Object.keys(out) as (keyof CashMetrics)[]) out[k] += r.current[k];
    }
    return out;
  };
  const org = sumRows((k) => k === "organic");
  const paid = sumRows((k) => k === "paid");
  const cell = (v: number | null, f: ValueFormat) =>
    v === null ? <span className="text-muted-foreground">—</span> : formatValue(v, f);
  const per = (a: number | null, b: number) => (a !== null && b > 0 ? a / b : null);

  const rows: {
    label: string;
    hint?: string;
    organic: number | null;
    paid: number | null;
    format: ValueFormat;
    sales?: boolean;
  }[] = [
    {
      label: "Views / impressions",
      organic: organicViews,
      paid: paidOn ? meta.totals.impressions.current : null,
      format: "compact",
    },
    {
      label: "Link clicks",
      hint: "Organic: website, bio and post clicks · Paid: link clicks on ads",
      organic: organicClicks,
      paid: paidOn ? meta.totals.linkClicks.current : null,
      format: "number",
    },
    { label: "Ad spend", organic: null, paid: spend, format: "money" },
    { label: "Leads", organic: org.leads, paid: paid.leads, format: "number", sales: true },
    {
      label: "Calls booked",
      organic: org.booked,
      paid: paid.booked,
      format: "number",
      sales: true,
    },
    { label: "Closes", organic: org.closed, paid: paid.closed, format: "number", sales: true },
    {
      label: "Cash collected",
      organic: org.cashCents / 100,
      paid: paid.cashCents / 100,
      format: "money",
      sales: true,
    },
    {
      label: "Cost per lead",
      hint: "Ad spend ÷ leads credited to Meta Ads",
      organic: null,
      paid: per(spend, paid.leads),
      format: "money",
      sales: true,
    },
    {
      label: "Cost per booked call",
      hint: "Ad spend ÷ calls booked",
      organic: null,
      paid: per(spend, paid.booked),
      format: "money",
      sales: true,
    },
    {
      label: "ROAS",
      hint: "Cash collected ÷ ad spend",
      organic: null,
      paid: spend ? paid.cashCents / 100 / spend : null,
      format: "decimal",
      sales: true,
    },
  ];
  const shown = rows.filter((r) => !r.sales || sales);

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] text-sm">
        <thead>
          <tr className="border-b border-border">
            <th className="px-2.5 py-2 text-left text-2xs font-medium text-muted-foreground">
              Metric
            </th>
            <th className="px-2.5 py-2 text-right text-2xs font-medium text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                {organic.map((c) => (
                  <ChannelLogo key={c.id} id={c.id} size={13} />
                ))}
                <span className="ml-1">Organic</span>
              </span>
            </th>
            <th className="px-2.5 py-2 text-right text-2xs font-medium text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <ChannelLogo id="meta" size={14} />
                Paid · Meta Ads
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={r.label} className="border-b border-border last:border-0">
              <td className="px-2.5 py-2 text-muted-foreground" title={r.hint}>
                {r.label}
                {r.hint && <span className="ml-1 cursor-help text-[10px] opacity-60">ⓘ</span>}
              </td>
              <td className="px-2.5 py-2 text-right tabular-nums text-foreground/85">
                {cell(r.organic, r.format)}
              </td>
              <td className="px-2.5 py-2 text-right tabular-nums text-foreground/85">
                {r.label === "ROAS" && r.paid !== null
                  ? `${r.paid.toFixed(2)}x`
                  : cell(r.paid, r.format)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!sales && (
        <p className="mt-2 px-2.5 text-2xs text-muted-foreground">
          Leads, calls and cash per side appear here once sales have loaded.
        </p>
      )}
      {sales && (
        <p className="mt-2 px-2.5 text-2xs text-muted-foreground">
          Sales rows leave out leads with no utm_source (
          {formatValue(sales.unattributed.current.leads, "number")} this period). A lead counts as
          paid when its utm_source is Meta or its traffic source is Meta Ads.
        </p>
      )}
    </div>
  );
}

interface Row {
  label: string;
  hint?: string;
  format: ValueFormat;
  value: (s: ChannelSummary) => number | null;
  lowerIsBetter?: boolean;
}

const ROWS: Row[] = [
  { label: "Followers", format: "number", value: (s) => s.followers },
  { label: "New followers", format: "number", value: (s) => s.newFollowers.current },
  {
    label: "Follower growth",
    hint: "New followers in the period ÷ followers at the start of it",
    format: "percent",
    value: (s) =>
      s.followers !== null &&
      s.newFollowers.current !== null &&
      s.followers - s.newFollowers.current > 0
        ? s.newFollowers.current / (s.followers - s.newFollowers.current)
        : null,
  },
  {
    label: "Views / impressions",
    hint: "LinkedIn reports impressions, not plays",
    format: "number",
    value: (s) => s.views.current,
  },
  { label: "Posts published", format: "number", value: (s) => s.posts.current },
  {
    label: "Views per new post",
    hint: "Views on posts published in this period ÷ number of those posts",
    format: "number",
    value: (s) => s.viewsPerPost.current,
  },
  {
    label: "Engagements",
    hint: "Likes + comments + shares (+ saves on Instagram)",
    format: "number",
    value: (s) => s.engagements.current,
  },
  {
    label: "Engagement rate",
    hint: "Engagements ÷ views",
    format: "percent",
    value: (s) => s.engagementRate.current,
  },
  {
    label: "Link / profile clicks",
    hint: "Instagram: website + contact taps · TikTok: bio link · LinkedIn: post clicks",
    format: "number",
    value: (s) => s.linkClicks.current,
  },
  {
    label: "Watch time",
    hint: "Instagram: reels · TikTok: all videos · YouTube: all videos · LinkedIn: video posts",
    format: "hours",
    value: (s) => s.watchHours.current,
  },
  {
    label: "New followers per 1k views",
    hint: "How well views turn into followers",
    format: "decimal",
    value: (s) =>
      s.newFollowers.current !== null && s.views.current
        ? (s.newFollowers.current / s.views.current) * 1000
        : null,
  },
];

function ComparisonTable({ live }: { live: Live[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead>
          <tr className="border-b border-border">
            <th className="px-2.5 py-2 text-left text-2xs font-medium text-muted-foreground">
              Metric
            </th>
            {live.map((l) => (
              <th
                key={l.meta.id}
                className="px-2.5 py-2 text-right text-2xs font-medium text-muted-foreground"
              >
                <span className="inline-flex items-center gap-1.5">
                  <ChannelLogo id={l.meta.id} size={14} />
                  {l.meta.name}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ROWS.map((row) => {
            const values = live.map((l) => row.value(l.summary));
            const nums = values.filter((v): v is number => v !== null);
            const best =
              nums.length > 1 ? (row.lowerIsBetter ? Math.min(...nums) : Math.max(...nums)) : null;
            return (
              <tr key={row.label} className="border-b border-border last:border-0">
                <td className="px-2.5 py-2 text-muted-foreground" title={row.hint}>
                  {row.label}
                  {row.hint && <span className="ml-1 cursor-help text-[10px] opacity-60">ⓘ</span>}
                </td>
                {values.map((v, i) => (
                  <td
                    key={live[i].meta.id}
                    className={`px-2.5 py-2 text-right tabular-nums ${v !== null && v === best ? "font-semibold text-foreground" : "text-foreground/80"}`}
                  >
                    {v === null ? (
                      <span className="text-muted-foreground">Not tracked</span>
                    ) : (
                      formatValue(v, row.format)
                    )}
                    {v !== null && v === best && (
                      <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                        best
                      </span>
                    )}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default function Overview({
  channels,
  loading,
  windsorMissing,
  reports,
  timeframe,
  cash,
  socialSample,
}: OverviewProps) {
  const organic = channels.filter((c) => c.kind === "organic");
  const live: Live[] = organic.flatMap((meta) => {
    const report = reports[meta.id];
    return report && report.status === "ok" ? [{ meta, summary: report.summary, report }] : [];
  });
  const paidShown = channels.some((c) => c.id === "meta");
  const missing = channels.filter((m) => reports[m.id]?.status === "not_connected");
  const metaReport = reports.meta?.platform === "meta" ? (reports.meta as MetaReport) : undefined;
  const anyLoaded = channels.some((c) => reports[c.id]);

  const byDate = new Map<string, Record<string, number | string>>();
  for (const l of live) {
    for (const d of l.report.daily) {
      const row = byDate.get(d.date) ?? { date: d.date };
      row[l.meta.id] = d.views;
      byDate.set(d.date, row);
    }
  }
  const chartData = Array.from(byDate.values()).sort((a, b) =>
    String(a.date).localeCompare(String(b.date)),
  );

  const followers: Compare = (() => {
    const vals = live.map((l) => l.summary.followers).filter((v): v is number => v !== null);
    return { current: vals.length ? vals.reduce((s, v) => s + v, 0) : null, previous: null };
  })();

  return (
    <section id="content-overview" className="scroll-mt-20">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="mb-1 text-xs text-muted-foreground">Overview</div>
          <h2 className="text-xl font-semibold tracking-[-0.015em] text-foreground">
            All channels
          </h2>
          <p className="text-sm text-muted-foreground">
            What each channel brought in, side by side.
            {paidShown && organic.length > 0
              ? " Totals are organic; Meta Ads is paid and kept apart."
              : ""}
          </p>
        </div>
        <p className="text-xs text-muted-foreground">{timeframe}</p>
      </div>

      {!anyLoaded ? (
        <div className="rounded-lg border border-border bg-card px-4 py-10 text-center text-sm text-muted-foreground">
          {loading ? "Loading channels…" : "No channel numbers yet."}
        </div>
      ) : (
        <div className="space-y-4">
          {live.length > 0 && (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              <TotalCard
                label="Total audience"
                value={followers}
                live={live}
                pick={(s) => s.followers}
                hint="Followers + subscribers across channels (the same person can follow on several)"
              />
              <TotalCard
                label="New followers"
                value={addUp(live, (s) => s.newFollowers)}
                live={live}
                pick={(s) => s.newFollowers.current}
              />
              <TotalCard
                label="Organic views & impressions"
                value={addUp(live, (s) => s.views)}
                live={live}
                pick={(s) => s.views.current}
              />
              <TotalCard
                label="Engagements"
                value={addUp(live, (s) => s.engagements)}
                live={live}
                pick={(s) => s.engagements.current}
              />
              <TotalCard
                label="Posts published"
                value={addUp(live, (s) => s.posts)}
                live={live}
                pick={(s) => s.posts.current}
                format="number"
              />
              <TotalCard
                label="Link & profile clicks"
                value={addUp(live, (s) => s.linkClicks)}
                live={live}
                pick={(s) => s.linkClicks.current}
                format="number"
              />
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {live.map((l) => (
              <ChannelCard key={l.meta.id} live={l} />
            ))}
            {metaReport?.status === "ok" && <MetaCard report={metaReport} />}
            {missing.map((m) => (
              <div
                key={m.id}
                className="flex flex-col justify-center rounded-lg border border-dashed border-border bg-card p-4 text-sm text-muted-foreground"
              >
                <span className="flex items-center gap-2 font-medium text-foreground">
                  <ChannelLogo id={m.id} size={18} />
                  {m.name}
                </span>
                {windsorMissing ? (
                  <>
                    <span className="mt-2">Not tracked</span>
                    <Link
                      to="/integrations"
                      hash="content-channels"
                      className="mt-1 text-xs font-medium text-accent hover:underline"
                    >
                      Connect →
                    </Link>
                  </>
                ) : (
                  <a href={`#channel-${m.id}`} className="mt-2 hover:text-foreground">
                    No data for this period
                  </a>
                )}
              </div>
            ))}
          </div>

          {live.length > 0 && (
            <div className="grid grid-cols-1 gap-4">
              {paidShown && (
                <Panel
                  title="Organic vs paid"
                  subtitle="The organic channels added up, next to Meta Ads"
                >
                  <OrganicVsPaid
                    live={live}
                    organic={organic}
                    meta={metaReport}
                    cash={cash}
                    sameSource={!!cash && cash.sample === socialSample}
                  />
                </Panel>
              )}
              <Panel
                title="Daily views by channel"
                subtitle={`Organic channels${organic.some((c) => c.id === "linkedin") ? " · LinkedIn shows impressions" : ""}`}
              >
                <TimeChart
                  data={chartData}
                  series={live.map((l) => ({
                    key: l.meta.id,
                    label: l.meta.name,
                    color: l.meta.color,
                  }))}
                  kind="line"
                  height={260}
                />
              </Panel>
              {live.length > 1 && (
                <Panel
                  title="Head to head"
                  subtitle="Organic channels · bold = best on that row · hover a metric for how it's counted"
                >
                  <ComparisonTable live={live} />
                </Panel>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
