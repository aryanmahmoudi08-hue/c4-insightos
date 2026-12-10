import { HoverTip, TipRow } from "@/components/content-dash/ui/HoverTip";
import { TikTokReport, TikTokVideo } from "@/lib/content-dash/types";
import { CHANNEL_BY_ID } from "@/lib/content-dash/channels";
import { weightedAverage } from "@/lib/content-dash/metrics";
import {
  formatDate,
  formatDuration,
  formatNumber,
  formatPercent,
  truncate,
} from "@/lib/content-dash/format";
import KpiCard from "@/components/content-dash/ui/KpiCard";
import Panel from "@/components/content-dash/ui/Panel";
import TimeChart from "@/components/content-dash/ui/TimeChart";
import DataTable, { Column } from "@/components/content-dash/ui/DataTable";
import BreakdownList from "@/components/content-dash/ui/BreakdownList";
import FormatTable from "@/components/content-dash/ui/FormatTable";
import Thumb from "@/components/content-dash/ui/Thumb";

const COLOR = CHANNEL_BY_ID.tiktok.color;

const pctWatched = (v: TikTokVideo) =>
  v.avgWatchSec !== null && v.durationSec ? Math.min(v.avgWatchSec / v.durationSec, 1) : null;

function lengthBucket(v: TikTokVideo): string {
  const d = v.durationSec ?? 0;
  if (d < 15) return "Under 15s";
  if (d < 30) return "15–30s";
  if (d < 60) return "30–60s";
  return "Over 60s";
}

const COLUMNS: Column<TikTokVideo>[] = [
  {
    key: "video",
    label: "Video",
    render: (v) => (
      <span className="flex items-center gap-2.5">
        <Thumb src={v.thumbnailUrl} alt="" color={COLOR} />
        <span className="max-w-[220px] text-foreground">{truncate(v.caption, 70)}</span>
      </span>
    ),
  },
  {
    key: "date",
    label: "Date",
    sortValue: (v) => v.date,
    render: (v) => (
      <span className="whitespace-nowrap text-muted-foreground">{formatDate(v.date)}</span>
    ),
  },
  {
    key: "length",
    label: "Length",
    align: "right",
    sortValue: (v) => v.durationSec,
    render: (v) => formatDuration(v.durationSec),
  },
  {
    key: "views",
    label: "Views",
    align: "right",
    sortValue: (v) => v.views,
    render: (v) => formatNumber(v.views),
  },
  {
    key: "reach",
    label: "Reach",
    align: "right",
    sortValue: (v) => v.reach,
    render: (v) => formatNumber(v.reach),
  },
  {
    key: "avg",
    label: "Avg watch",
    align: "right",
    sortValue: (v) => v.avgWatchSec,
    render: (v) => formatDuration(v.avgWatchSec),
  },
  {
    key: "pct",
    label: "% watched",
    align: "right",
    hint: "Average watch time ÷ video length",
    sortValue: pctWatched,
    render: (v) => {
      const p = pctWatched(v);
      return p === null ? "—" : formatPercent(p, 0);
    },
  },
  {
    key: "full",
    label: "Completion",
    align: "right",
    hint: "Share of viewers who watched to the end",
    sortValue: (v) => v.fullWatchRate,
    render: (v) => (v.fullWatchRate === null ? "—" : formatPercent(v.fullWatchRate)),
  },
  {
    key: "likes",
    label: "Likes",
    align: "right",
    sortValue: (v) => v.likes,
    render: (v) => formatNumber(v.likes),
  },
  {
    key: "comments",
    label: "Comments",
    align: "right",
    sortValue: (v) => v.comments,
    render: (v) => formatNumber(v.comments),
  },
  {
    key: "shares",
    label: "Shares",
    align: "right",
    sortValue: (v) => v.shares,
    render: (v) => formatNumber(v.shares),
  },
  {
    key: "saves",
    label: "Saves",
    align: "right",
    sortValue: (v) => v.saves,
    render: (v) => formatNumber(v.saves),
  },
  {
    key: "followers",
    label: "Follows",
    align: "right",
    hint: "Viewers who followed you from this video",
    sortValue: (v) => v.newFollowers,
    render: (v) => formatNumber(v.newFollowers),
  },
  {
    key: "profile",
    label: "Profile views",
    align: "right",
    sortValue: (v) => v.profileViews,
    render: (v) => formatNumber(v.profileViews),
  },
  {
    key: "er",
    label: "ER",
    align: "right",
    hint: "(likes + comments + shares + saves) ÷ views",
    sortValue: (v) => v.engagementRate,
    render: (v) => formatPercent(v.engagementRate),
  },
];

export default function TikTokSection({ report }: { report: TikTokReport }) {
  const t = report.totals;
  const s = report.summary;
  const vids = report.videos;
  const days = report.days.map((d) => ({ ...d }));
  const avgWatch = weightedAverage(
    vids,
    (v) => v.avgWatchSec,
    (v) => v.views,
  );
  const avgPct = weightedAverage(vids, pctWatched, (v) => v.views);
  const avgFull = weightedAverage(
    vids,
    (v) => v.fullWatchRate,
    (v) => v.views,
  );
  const avgLen = vids.length
    ? vids.reduce((sum, v) => sum + (v.durationSec ?? 0), 0) / vids.length
    : null;
  const peak = [...report.activeHours]
    .sort((a, b) => b.level - a.level)
    .slice(0, 3)
    .map((h) => h.hour)
    .sort((a, b) => a - b);

  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard label="Net new followers" value={t.newFollowers} />
        <KpiCard label="Followers lost" value={t.lostFollowers} lowerIsBetter />
        <KpiCard label="Video views" value={t.views} format="compact" />
        <KpiCard label="Profile views" value={t.profileViews} />
        <KpiCard
          label="Engagement rate"
          value={s.engagementRate}
          format="percent"
          pointsChange
          hint="(likes + comments + shares) ÷ views"
        />
        <KpiCard label="Videos posted" value={s.posts} />
        <KpiCard label="Likes" value={t.likes} format="compact" />
        <KpiCard label="Comments" value={t.comments} />
        <KpiCard label="Shares" value={t.shares} />
        <KpiCard
          label="Engaged viewers"
          value={t.engagedAudience}
          format="compact"
          hint="Sum of daily people who liked, commented or shared"
        />
        <KpiCard label="Bio link clicks" value={t.bioLinkClicks} />
        <KpiCard label="Lead form submissions" value={t.leadSubmissions} />
      </div>

      <Panel title="Watch behaviour" subtitle="Videos posted in this period, weighted by views">
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-4">
          <Stat label="Avg watch time" value={formatDuration(avgWatch)} />
          <Stat
            label="Avg % watched"
            value={avgPct === null ? "—" : formatPercent(avgPct, 0)}
            note="Watch time ÷ length"
          />
          <Stat
            label="Completion rate"
            value={avgFull === null ? "—" : formatPercent(avgFull)}
            note="Watched to the end"
          />
          <Stat label="Avg video length" value={formatDuration(avgLen)} />
        </div>
      </Panel>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title="Daily video views">
          <TimeChart
            data={days}
            series={[{ key: "views", label: "Video views", color: COLOR }]}
            kind="area"
          />
        </Panel>
        <Panel title="Net new followers per day">
          <TimeChart
            data={days}
            series={[{ key: "newFollowers", label: "Net new followers", color: COLOR }]}
            kind="bar"
            format="number"
          />
        </Panel>
      </div>

      <Panel
        title="Which length works"
        subtitle="Average per video posted in this period · bold = best"
      >
        <FormatTable
          items={vids}
          groupOf={lengthBucket}
          color={COLOR}
          metrics={[
            { label: "Views", format: "compact", value: (v) => v.views },
            { label: "Avg watch", format: "duration", value: (v) => v.avgWatchSec },
            { label: "% watched", format: "percent", value: pctWatched },
            { label: "Completion", format: "percent", value: (v) => v.fullWatchRate },
            { label: "ER", format: "percent", value: (v) => v.engagementRate },
            { label: "Follows", format: "number", value: (v) => v.newFollowers },
          ]}
        />
      </Panel>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <BreakdownList
          title="Where views came from"
          subtitle="Weighted by each video's views"
          items={report.trafficSources}
          color={COLOR}
        />
        <BreakdownList
          title="New vs returning viewers"
          subtitle="Weighted by each video's views"
          items={report.viewerTypes}
          color={COLOR}
        />
        <Panel
          title="When your followers are online"
          subtitle={
            peak.length
              ? `Busiest: ${peak.map(hourLabel).join(", ")} (account time zone)`
              : undefined
          }
        >
          {report.activeHours.length === 0 ? (
            <p className="text-sm text-muted-foreground">Not reported for this account.</p>
          ) : (
            <div>
              <div className="group/bar flex h-28 items-end gap-[2px]">
                {report.activeHours.map((h) => (
                  <HoverTip
                    key={h.hour}
                    content={
                      <TipRow
                        color={COLOR}
                        label={hourLabel(h.hour)}
                        value={`${formatPercent(h.level, 0)} of peak`}
                      />
                    }
                  >
                    <div className="group/seg flex h-full flex-1 cursor-default items-end">
                      <div
                        className="w-full rounded-t-[3px] transition-[filter] group-hover/seg:brightness-125"
                        style={{
                          height: `${Math.max(h.level * 100, 3)}%`,
                          backgroundColor: COLOR,
                          opacity: 0.35 + h.level * 0.65,
                        }}
                      />
                    </div>
                  </HoverTip>
                ))}
              </div>
              <div className="mt-1 flex justify-between text-[10px] text-muted-foreground">
                <span>12am</span>
                <span>6am</span>
                <span>12pm</span>
                <span>6pm</span>
                <span>11pm</span>
              </div>
            </div>
          )}
        </Panel>
      </div>

      <Panel
        title="Videos"
        subtitle="Posted in this period · lifetime numbers (TikTok doesn't give per-day video stats)"
      >
        <DataTable
          rows={vids}
          columns={COLUMNS}
          rowKey={(v) => v.id}
          rowHref={(v) => v.url}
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

function hourLabel(h: number) {
  const suffix = h < 12 ? "am" : "pm";
  const hr = h % 12 === 0 ? 12 : h % 12;
  return `${hr}${suffix}`;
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
