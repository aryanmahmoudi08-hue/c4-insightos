import {
  CashMetrics,
  CashReport,
  CashRow,
  PlatformId,
  PlatformReport,
} from "@/lib/content-dash/types";
import { CHANNELS } from "@/lib/content-dash/channels";
import ChannelLogo from "@/components/content-dash/ui/ChannelLogo";
import {
  formatMoney,
  formatNumber,
  formatPercent,
  formatValue,
  truncate,
} from "@/lib/content-dash/format";
import KpiCard from "@/components/content-dash/ui/KpiCard";
import Panel from "@/components/content-dash/ui/Panel";

const UNTRACED = "#5b6478";

interface CashSectionProps {
  report: CashReport | undefined;
  error: string | null;
  loading: boolean;
  timeframe: string;
  /** Social reports, for views and clicks next to the cash. */
  social: Partial<Record<PlatformId, PlatformReport>>;
  /** True when the social numbers are sample data. */
  socialSample: boolean;
}

const dollars = (cents: number) => cents / 100;
const colorOf = (platform: string | null) =>
  CHANNELS.find((c) => c.name === platform)?.color ?? UNTRACED;
const idOf = (platform: string | null) => CHANNELS.find((c) => c.name === platform)?.id ?? null;
const ratio = (a: number, b: number) => (b > 0 ? a / b : null);

function compare(row: CashRow, pick: (m: CashMetrics) => number) {
  return { current: pick(row.current), previous: pick(row.previous) };
}

function Th({ children, right }: { children: React.ReactNode; right?: boolean }) {
  return (
    <th
      className={`whitespace-nowrap px-2.5 py-2 text-2xs font-medium text-muted-foreground ${right ? "text-right" : "text-left"}`}
    >
      {children}
    </th>
  );
}
function Td({
  children,
  right,
  muted,
  strong,
}: {
  children: React.ReactNode;
  right?: boolean;
  muted?: boolean;
  strong?: boolean;
}) {
  return (
    <td
      className={`whitespace-nowrap px-2.5 py-2 ${right ? "text-right tabular-nums" : "text-left"} ${
        muted
          ? "text-muted-foreground"
          : strong
            ? "font-semibold text-foreground"
            : "text-foreground/85"
      }`}
    >
      {children}
    </td>
  );
}

function ChannelLabel({ platform, label }: { platform: string | null; label: string }) {
  const id = idOf(platform);
  return (
    <span className="inline-flex items-center gap-2">
      {id ? (
        <ChannelLogo id={id} size={15} />
      ) : (
        <span
          className="mx-[3.5px] h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: colorOf(platform) }}
        />
      )}
      {label}
    </span>
  );
}

/** One stacked bar: each channel's share of the cash, untraced cash in grey. */
function CashSplit({ report }: { report: CashReport }) {
  const parts = [
    ...report.byPlatform.map((r) => ({
      key: r.key,
      label: r.label,
      color: colorOf(r.platform),
      cents: r.current.cashCents,
    })),
    {
      key: "unattributed",
      label: "Not traced to a channel",
      color: UNTRACED,
      cents: report.unattributed.current.cashCents,
    },
  ].filter((p) => p.cents > 0);
  const total = parts.reduce((s, p) => s + p.cents, 0);
  if (total === 0)
    return <p className="text-sm text-muted-foreground">No cash collected in this period.</p>;
  return (
    <div>
      <div
        className="flex h-3 w-full gap-[2px] overflow-hidden rounded-full"
        aria-label="Cash by channel"
      >
        {parts.map((p) => (
          <div
            key={p.key}
            className="h-full first:rounded-l-full last:rounded-r-full"
            style={{ width: `${(p.cents / total) * 100}%`, backgroundColor: p.color }}
            title={`${p.label}: ${formatMoney(dollars(p.cents))} (${formatPercent(p.cents / total, 0)})`}
          />
        ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5">
        {parts.map((p) => (
          <li key={p.key} className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: p.color }} />
            {p.label}
            <span className="tabular-nums text-foreground">
              {formatMoney(dollars(p.cents), true)}
            </span>
            <span className="tabular-nums">{formatPercent(p.cents / total, 0)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Coverage({ report }: { report: CashReport }) {
  const t = report.totals.current;
  const u = report.unattributed.current;
  const tracedLeads = t.leads - u.leads;
  const postLeads = report.byFormat
    .filter((r) => r.label !== "Not tied to a post")
    .reduce((s, r) => s + r.current.leads, 0);
  const items = [
    {
      label: "Cash traced to a channel",
      value: ratio(t.cashCents - u.cashCents, t.cashCents),
      note: `${formatMoney(dollars(u.cashCents))} has no utm_source`,
    },
    {
      label: "Leads traced to a channel",
      value: ratio(tracedLeads, t.leads),
      note: `${formatNumber(u.leads)} of ${formatNumber(t.leads)} leads have no utm_source`,
    },
    {
      label: "Traced leads tied to a post",
      value: ratio(postLeads, tracedLeads),
      note: "utm_content matched a post in the content library",
    },
  ];
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
      {items.map((i) => (
        <div key={i.label}>
          <p className="text-xs text-muted-foreground">{i.label}</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-foreground">
            {i.value === null ? "—" : formatPercent(i.value, 0)}
          </p>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-accent"
              style={{ width: `${(i.value ?? 0) * 100}%` }}
            />
          </div>
          <p className="mt-1.5 text-2xs text-muted-foreground">{i.note}</p>
        </div>
      ))}
    </div>
  );
}

function ChannelTable({
  report,
  social,
  showSocial,
}: {
  report: CashReport;
  social: CashSectionProps["social"];
  showSocial: boolean;
}) {
  const rows = [...report.byPlatform, report.unattributed];
  const best = (vals: (number | null)[]) => {
    const nums = vals.filter((v): v is number => v !== null);
    return nums.length > 1 ? Math.max(...nums) : null;
  };
  const metrics = rows.map((r) => {
    const s = idOf(r.platform) ? social[idOf(r.platform)!] : undefined;
    const views = showSocial && s && s.status === "ok" ? s.summary.views.current : null;
    const clicks = showSocial && s && s.status === "ok" ? s.summary.linkClicks.current : null;
    const c = r.current;
    return {
      row: r,
      showRate: ratio(c.showed, c.booked),
      closeRate: ratio(c.closed, c.booked),
      bookRate: ratio(c.booked, c.leads),
      cashPerLead: ratio(dollars(c.cashCents), c.leads),
      views,
      clicks,
      clickToLead: clicks ? ratio(c.leads, clicks) : null,
      cashPer1k: views ? (dollars(c.cashCents) / views) * 1000 : null,
      leadsPer1k: views ? (c.leads / views) * 1000 : null,
    };
  });
  const traced = metrics.slice(0, -1);
  const bestCash = best(traced.map((m) => m.row.current.cashCents));
  const bestPerLead = best(traced.map((m) => m.cashPerLead));
  const bestPer1k = best(traced.map((m) => m.cashPer1k));
  const bestBook = best(traced.map((m) => m.bookRate));
  const bestClose = best(traced.map((m) => m.closeRate));
  const bestShow = best(traced.map((m) => m.showRate));
  const mark = (v: number | null, b: number | null) => v !== null && v === b;

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1080px] text-sm">
        <thead>
          <tr className="border-b border-border">
            <Th>Channel</Th>
            {showSocial && <Th right>Views</Th>}
            {showSocial && <Th right>Link clicks</Th>}
            {showSocial && <Th right>Click → lead</Th>}
            <Th right>Leads</Th>
            <Th right>Booked</Th>
            <Th right>Lead → booked</Th>
            <Th right>Show rate</Th>
            <Th right>Closes</Th>
            <Th right>Booked → close</Th>
            <Th right>Cash</Th>
            <Th right>Cash / lead</Th>
            {showSocial && <Th right>Cash / 1k views</Th>}
          </tr>
        </thead>
        <tbody>
          {metrics.map((m) => {
            const muted = m.row.key === "unattributed";
            const c = m.row.current;
            return (
              <tr key={m.row.key} className="border-b border-border last:border-0">
                <Td muted={muted}>
                  <ChannelLabel
                    platform={m.row.platform}
                    label={muted ? "Not traced to a channel" : m.row.label}
                  />
                </Td>
                {showSocial && (
                  <Td right muted={muted}>
                    {formatValue(m.views, "compact")}
                  </Td>
                )}
                {showSocial && (
                  <Td right muted={muted}>
                    {formatValue(m.clicks, "number")}
                  </Td>
                )}
                {showSocial && (
                  <Td right muted={muted}>
                    {formatValue(m.clickToLead, "percent")}
                  </Td>
                )}
                <Td right muted={muted}>
                  {formatNumber(c.leads)}
                </Td>
                <Td right muted={muted}>
                  {formatNumber(c.booked)}
                </Td>
                <Td right muted={muted} strong={!muted && mark(m.bookRate, bestBook)}>
                  {formatValue(m.bookRate, "percent")}
                </Td>
                <Td right muted={muted} strong={!muted && mark(m.showRate, bestShow)}>
                  {formatValue(m.showRate, "percent")}
                </Td>
                <Td right muted={muted}>
                  {formatNumber(c.closed)}
                </Td>
                <Td right muted={muted} strong={!muted && mark(m.closeRate, bestClose)}>
                  {formatValue(m.closeRate, "percent")}
                </Td>
                <Td right muted={muted} strong={!muted && mark(c.cashCents, bestCash)}>
                  {formatMoney(dollars(c.cashCents))}
                </Td>
                <Td right muted={muted} strong={!muted && mark(m.cashPerLead, bestPerLead)}>
                  {formatValue(m.cashPerLead, "money")}
                </Td>
                {showSocial && (
                  <Td right muted={muted} strong={!muted && mark(m.cashPer1k, bestPer1k)}>
                    {formatValue(m.cashPer1k, "money")}
                  </Td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function BreakdownTable({
  rows,
  firstColumn,
  emptyLabel,
}: {
  rows: CashRow[];
  firstColumn: string;
  emptyLabel: string;
}) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{emptyLabel}</p>;
  const groups = CHANNELS.map((c) => c.name).filter((name) =>
    rows.some((r) => r.platform === name),
  );
  const ordered = groups.flatMap((g) =>
    rows
      .filter((r) => r.platform === g)
      .sort((a, b) =>
        a.label === "Not tied to a post"
          ? 1
          : b.label === "Not tied to a post"
            ? -1
            : b.current.cashCents - a.current.cashCents || b.current.leads - a.current.leads,
      ),
  );
  const others = rows.filter((r) => !groups.includes(r.platform ?? ""));
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-sm">
        <thead>
          <tr className="border-b border-border">
            <Th>Channel</Th>
            <Th>{firstColumn}</Th>
            <Th right>Leads</Th>
            <Th right>Booked</Th>
            <Th right>Closes</Th>
            <Th right>Cash</Th>
            <Th right>Cash / lead</Th>
            <Th right>Revenue</Th>
          </tr>
        </thead>
        <tbody>
          {[...ordered, ...others].map((r) => {
            const muted = r.label === "Not tied to a post";
            const c = r.current;
            return (
              <tr key={r.key} className="border-b border-border last:border-0">
                <Td muted={muted}>
                  <ChannelLabel platform={r.platform} label={r.platform ?? "Other"} />
                </Td>
                <Td muted={muted}>{r.label}</Td>
                <Td right muted={muted}>
                  {formatNumber(c.leads)}
                </Td>
                <Td right muted={muted}>
                  {formatNumber(c.booked)}
                </Td>
                <Td right muted={muted}>
                  {formatNumber(c.closed)}
                </Td>
                <Td right muted={muted} strong={!muted && c.cashCents > 0}>
                  {formatMoney(dollars(c.cashCents))}
                </Td>
                <Td right muted={muted}>
                  {formatValue(ratio(dollars(c.cashCents), c.leads), "money")}
                </Td>
                <Td right muted={muted}>
                  {formatMoney(dollars(c.revenueCents))}
                </Td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function TopPosts({ rows }: { rows: CashRow[] }) {
  if (rows.length === 0)
    return (
      <p className="text-sm text-muted-foreground">
        No lead in this period came through a link tagged to a post.
      </p>
    );
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-sm">
        <thead>
          <tr className="border-b border-border">
            <Th>Post</Th>
            <Th>Channel</Th>
            <Th right>Leads</Th>
            <Th right>Booked</Th>
            <Th right>Closes</Th>
            <Th right>Cash</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-border last:border-0">
              <Td>
                <span title={r.label}>{truncate(r.label, 60)}</span>
              </Td>
              <Td muted>
                <ChannelLabel platform={r.platform} label={r.platform ?? "No channel"} />
              </Td>
              <Td right>{formatNumber(r.current.leads)}</Td>
              <Td right>{formatNumber(r.current.booked)}</Td>
              <Td right>{formatNumber(r.current.closed)}</Td>
              <Td right strong={r.current.cashCents > 0}>
                {formatMoney(dollars(r.current.cashCents))}
              </Td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function CashSection({
  report,
  error,
  loading,
  timeframe,
  social,
  socialSample,
}: CashSectionProps) {
  const showSocial = report ? report.sample === socialSample : false;
  const t = report?.totals;

  return (
    <section id="content-cash" className="scroll-mt-20 border-t border-border pt-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="mb-1 text-xs text-muted-foreground">
            Sales · from this workspace&apos;s leads and calls
          </div>
          <h2 className="text-xl font-semibold tracking-[-0.015em] text-foreground">
            Cash & leads by channel
          </h2>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Each lead is credited to the first link it came through: utm_source for the channel,
            utm_content for the post. Leads whose traffic source is Meta Ads count as Meta Ads, as
            on the Main Hub.
          </p>
        </div>
        <div className="flex flex-col items-end gap-1.5 text-xs text-muted-foreground">
          <p>{timeframe}</p>
        </div>
      </div>

      {error ? (
        <div className="rounded-lg border border-dashed border-border bg-card px-6 py-8 text-center">
          <p className="text-sm font-medium text-foreground">Couldn&apos;t load sales</p>
          <p className="mx-auto mt-1 max-w-lg text-sm text-muted-foreground">{error}</p>
        </div>
      ) : !report || !t ? (
        <div className="rounded-lg border border-border bg-card px-4 py-10 text-center text-sm text-muted-foreground">
          {loading ? "Loading sales…" : "No data."}
        </div>
      ) : (
        <div className={`space-y-4 transition-opacity ${loading ? "opacity-60" : ""}`}>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <KpiCard
              label="Cash collected"
              value={compare(t, (m) => dollars(m.cashCents))}
              format="money"
            />
            <KpiCard
              label="Revenue contracted"
              value={compare(t, (m) => dollars(m.revenueCents))}
              format="money"
              hint="Contract value on closed calls"
            />
            <KpiCard label="Leads" value={compare(t, (m) => m.leads)} />
            <KpiCard
              label="Applications"
              value={compare(t, (m) => m.applications)}
              hint="Submitted, not partial"
            />
            <KpiCard
              label="Calls booked"
              value={compare(t, (m) => m.booked)}
              hint="Calendly bookings"
            />
            <KpiCard
              label="Showed"
              value={compare(t, (m) => m.showed)}
              hint="Calls marked showed, as on the Main Hub"
            />
            <KpiCard
              label="Offers made"
              value={compare(t, (m) => m.offers)}
              hint="Calls with an offer made, or closed"
            />
            <KpiCard label="Closes" value={compare(t, (m) => m.closed)} />
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Panel
              title="Where the cash came from"
              subtitle="Cash collected in this period, by the channel of the lead it belongs to"
            >
              <CashSplit report={report} />
            </Panel>
            <Panel
              title="How much can be traced"
              subtitle="The rest is missing a UTM, so it can't be credited to a channel or a post"
            >
              <Coverage report={report} />
            </Panel>
          </div>

          <Panel
            title="Channel by channel"
            subtitle={
              showSocial
                ? "Bold = best channel on that column · views and clicks from each channel's section above"
                : "Bold = best channel on that column · views per channel are hidden while one side is sample data and the other is real"
            }
          >
            <ChannelTable report={report} social={social} showSocial={showSocial} />
          </Panel>

          <Panel
            title="By content type"
            subtitle="The format of the post a lead's link pointed at. 'Not tied to a post' = the link had no utm_content, or it didn't match a post in the content library."
          >
            <BreakdownTable
              rows={report.byFormat}
              firstColumn="Format"
              emptyLabel="No traced leads in this period."
            />
          </Panel>

          <div className="grid grid-cols-1 gap-4">
            <Panel title="By placement" subtitle="utm_medium as it arrived: bio, story, dm, …">
              <BreakdownTable
                rows={report.byPlacement}
                firstColumn="Placement"
                emptyLabel="No lead in this period carried a utm_medium."
              />
            </Panel>
            <Panel
              title="Top posts by cash"
              subtitle="Posts a lead's link named, with what they brought in this period"
            >
              <TopPosts rows={report.byContent} />
            </Panel>
          </div>

          <p className="text-xs text-muted-foreground">
            {report.sample ? "Mock data. " : ""}
            Same counting as the Top sources report: leads by created date, bookings from Calendly,
            closes and cash from closer-logged calls in the period. Non-USD cash is converted at its
            day&apos;s rate. Days are in UTC.
            {report.nonUsdExcluded > 0 &&
              ` ${report.nonUsdExcluded} call(s) in another currency had no exchange rate for their day and are left out.`}
          </p>
        </div>
      )}
    </section>
  );
}
