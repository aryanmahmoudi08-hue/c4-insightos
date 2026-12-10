import { InstagramPost, InstagramReport } from "@/lib/content-dash/types";
import { CHANNEL_BY_ID } from "@/lib/content-dash/channels";
import {
  formatDate,
  formatDuration,
  formatNumber,
  formatPercent,
  formatValue,
  truncate,
} from "@/lib/content-dash/format";
import KpiCard from "@/components/content-dash/ui/KpiCard";
import Panel from "@/components/content-dash/ui/Panel";
import TimeChart from "@/components/content-dash/ui/TimeChart";
import DataTable, { Column } from "@/components/content-dash/ui/DataTable";
import BreakdownList from "@/components/content-dash/ui/BreakdownList";
import FormatTable from "@/components/content-dash/ui/FormatTable";
import Thumb from "@/components/content-dash/ui/Thumb";

const COLOR = CHANNEL_BY_ID.instagram.color;
const SECOND = "#c6cedb";

const TYPE_LABEL: Record<string, string> = {
  REEL: "Reel",
  CAROUSEL: "Carousel",
  IMAGE: "Image",
  VIDEO: "Video",
};

const COLUMNS: Column<InstagramPost>[] = [
  {
    key: "post",
    label: "Post",
    render: (p) => (
      <span className="flex items-center gap-2.5">
        <Thumb src={p.thumbnailUrl} alt="" color={COLOR} />
        <span className="max-w-[220px] text-foreground">{truncate(p.caption, 70)}</span>
      </span>
    ),
  },
  {
    key: "date",
    label: "Date",
    sortValue: (p) => p.date,
    render: (p) => (
      <span className="whitespace-nowrap text-muted-foreground">{formatDate(p.date)}</span>
    ),
  },
  {
    key: "type",
    label: "Type",
    sortValue: (p) => p.type,
    render: (p) => <span className="text-muted-foreground">{TYPE_LABEL[p.type] ?? p.type}</span>,
  },
  {
    key: "views",
    label: "Views",
    align: "right",
    sortValue: (p) => p.views,
    render: (p) => formatNumber(p.views),
  },
  {
    key: "reach",
    label: "Reach",
    align: "right",
    sortValue: (p) => p.reach,
    render: (p) => formatNumber(p.reach),
  },
  {
    key: "skip",
    label: "Skip rate",
    align: "right",
    hint: "Reels: % of views that swiped away in the first 3 seconds. Lower is better.",
    sortValue: (p) => p.skipRate,
    render: (p) =>
      p.skipRate === null ? (
        <span className="text-muted-foreground">—</span>
      ) : (
        formatPercent(p.skipRate)
      ),
  },
  {
    key: "watch",
    label: "Avg watch",
    align: "right",
    hint: "Reels: average watch time per play",
    sortValue: (p) => p.avgWatchSec,
    render: (p) => formatDuration(p.avgWatchSec),
  },
  {
    key: "likes",
    label: "Likes",
    align: "right",
    sortValue: (p) => p.likes,
    render: (p) => formatNumber(p.likes),
  },
  {
    key: "comments",
    label: "Comments",
    align: "right",
    sortValue: (p) => p.comments,
    render: (p) => formatNumber(p.comments),
  },
  {
    key: "saves",
    label: "Saves",
    align: "right",
    sortValue: (p) => p.saves,
    render: (p) => formatNumber(p.saves),
  },
  {
    key: "shares",
    label: "Shares",
    align: "right",
    sortValue: (p) => p.shares,
    render: (p) => formatNumber(p.shares),
  },
  {
    key: "follows",
    label: "Follows",
    align: "right",
    hint: "People who followed after seeing this post",
    sortValue: (p) => p.follows,
    render: (p) => formatValue(p.follows, "number"),
  },
  {
    key: "er",
    label: "ER",
    align: "right",
    hint: "(likes + comments + saves + shares) ÷ views",
    sortValue: (p) => p.engagementRate,
    render: (p) => formatPercent(p.engagementRate),
  },
];

export default function InstagramSection({ report }: { report: InstagramReport }) {
  const t = report.totals;
  const s = report.summary;
  const daysData = report.days.map((d) => ({
    date: d.date,
    views: d.views,
    reach: d.reach,
    newFollowers: d.newFollowers,
  }));

  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard label="New followers" value={t.newFollowers} />
        <KpiCard label="Views" value={t.views} format="compact" />
        <KpiCard
          label="Reach"
          value={t.reach}
          format="compact"
          hint="Sum of daily unique accounts reached"
        />
        <KpiCard
          label="Reached non-followers"
          value={t.nonFollowerReachShare}
          format="percent"
          pointsChange
          hint="Share of reach that came from people who don't follow you yet"
        />
        <KpiCard
          label="Engagement rate"
          value={s.engagementRate}
          format="percent"
          pointsChange
          hint="Interactions ÷ views"
        />
        <KpiCard label="Posts" value={s.posts} />
        <KpiCard
          label="Interactions"
          value={t.interactions}
          format="compact"
          hint="Likes, comments, saves, shares"
        />
        <KpiCard label="Saves" value={t.saves} />
        <KpiCard label="Shares" value={t.shares} />
        <KpiCard label="Profile visits" value={t.profileViews} />
        <KpiCard label="Website & contact taps" value={s.linkClicks} />
        <KpiCard
          label="Accounts engaged"
          value={t.accountsEngaged}
          hint="Sum of daily accounts that interacted"
        />
      </div>

      <Panel
        title="Reels"
        subtitle="Reels posted in this period · watch time and skip rate are reels-only on Instagram"
      >
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-4">
          <Stat label="Reels posted" value={formatNumber(report.reels.count)} />
          <Stat
            label="Avg watch time"
            value={formatDuration(report.reels.avgWatchSec)}
            note="View-weighted"
          />
          <Stat
            label="Avg skip rate"
            value={
              report.reels.avgSkipRate === null ? "—" : formatPercent(report.reels.avgSkipRate)
            }
            note="Left in the first 3s. Lower is better."
          />
          <Stat
            label="Share of post views"
            value={
              report.reels.viewsShare === null ? "—" : formatPercent(report.reels.viewsShare, 0)
            }
            note="Views on reels ÷ views on all posts"
          />
        </div>
        <p className="mt-4 text-xs text-muted-foreground">
          Instagram doesn&apos;t share a 3-second hook rate. Skip rate is the inverse of it: a 30%
          skip rate means roughly 70% stayed past 3 seconds.
        </p>
      </Panel>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title="Daily views and reach">
          <TimeChart
            data={daysData}
            series={[
              { key: "views", label: "Views", color: COLOR },
              { key: "reach", label: "Reach", color: SECOND },
            ]}
            kind="area"
          />
        </Panel>
        <Panel title="New followers per day">
          <TimeChart
            data={daysData}
            series={[{ key: "newFollowers", label: "New followers", color: COLOR }]}
            kind="bar"
            format="number"
          />
        </Panel>
      </div>

      {report.activeStories.length > 0 && (
        <Panel
          title="Live stories"
          subtitle="Up in the last 24 hours. Instagram deletes story stats once a story expires."
        >
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {report.activeStories.map((st) => (
              <div key={st.id} className="flex gap-3 rounded-lg border border-border bg-muted p-3">
                <Thumb src={st.thumbnailUrl} alt="Story" color={COLOR} />
                <dl className="grid flex-1 grid-cols-3 gap-x-3 gap-y-1.5 text-xs">
                  <MiniStat label="Views" value={formatNumber(st.views)} />
                  <MiniStat label="Reach" value={formatNumber(st.reach)} />
                  <MiniStat label="Replies" value={formatNumber(st.replies)} />
                  <MiniStat
                    label="Taps fwd"
                    value={st.views ? formatPercent(st.tapsForward / st.views, 0) : "—"}
                  />
                  <MiniStat
                    label="Exits"
                    value={st.views ? formatPercent(st.exits / st.views, 0) : "—"}
                  />
                  <MiniStat label="Shares" value={formatNumber(st.shares)} />
                </dl>
              </div>
            ))}
          </div>
        </Panel>
      )}

      <Panel
        title="Which format works"
        subtitle="Average per post published in this period · bold = best format"
      >
        <FormatTable
          items={report.posts}
          groupOf={(p) => TYPE_LABEL[p.type] ?? p.type}
          color={COLOR}
          metrics={[
            { label: "Views", format: "compact", value: (p) => p.views },
            { label: "Reach", format: "compact", value: (p) => p.reach },
            { label: "ER", format: "percent", value: (p) => p.engagementRate },
            { label: "Saves", format: "number", value: (p) => p.saves },
            { label: "Shares", format: "number", value: (p) => p.shares },
            { label: "Follows", format: "number", value: (p) => p.follows },
          ]}
        />
      </Panel>

      <Panel
        title="Posts"
        subtitle="Published in this period · click a column to sort, a row to open the post"
      >
        <DataTable
          rows={report.posts}
          columns={COLUMNS}
          rowKey={(p) => p.id}
          rowHref={(p) => p.url}
          defaultSort="date"
        />
      </Panel>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        <BreakdownList title="Age" items={report.audience.age} color={COLOR} subtitle="Followers" />
        <BreakdownList
          title="Gender"
          items={report.audience.gender}
          color={COLOR}
          subtitle="Followers"
        />
        <BreakdownList
          title="Top countries"
          items={report.audience.country}
          color={COLOR}
          subtitle="Followers"
        />
        <BreakdownList
          title="Top cities"
          items={report.audience.city}
          color={COLOR}
          subtitle="Followers"
        />
      </div>
    </>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums text-foreground">{value}</p>
      {note && <p className="mt-0.5 text-[11px] text-muted-foreground">{note}</p>}
    </div>
  );
}

export function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums text-foreground">{value}</dd>
    </div>
  );
}
