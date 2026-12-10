import { YouTubeReport, YouTubeVideo } from "@/lib/content-dash/types";
import { CHANNEL_BY_ID } from "@/lib/content-dash/channels";
import {
  formatCompactNumber,
  formatDate,
  formatDuration,
  formatHours,
  formatNumber,
  formatPercent,
  truncate,
} from "@/lib/content-dash/format";
import KpiCard from "@/components/content-dash/ui/KpiCard";
import Panel from "@/components/content-dash/ui/Panel";
import TimeChart from "@/components/content-dash/ui/TimeChart";
import DataTable, { Column } from "@/components/content-dash/ui/DataTable";
import BreakdownList from "@/components/content-dash/ui/BreakdownList";
import Thumb from "@/components/content-dash/ui/Thumb";

const COLOR = CHANNEL_BY_ID.youtube.color;

const COLUMNS: Column<YouTubeVideo>[] = [
  {
    key: "video",
    label: "Video",
    render: (v) => (
      <span className="flex items-center gap-2.5">
        <Thumb src={v.thumbnailUrl} alt="" color={COLOR} />
        <span className="max-w-[240px] text-foreground">{truncate(v.title, 70)}</span>
      </span>
    ),
  },
  {
    key: "date",
    label: "Published",
    sortValue: (v) => v.date,
    render: (v) => (
      <span className="whitespace-nowrap text-muted-foreground">{formatDate(v.date)}</span>
    ),
  },
  {
    key: "views",
    label: "Views",
    align: "right",
    sortValue: (v) => v.views,
    render: (v) => formatNumber(v.views),
  },
  {
    key: "watch",
    label: "Watch time",
    align: "right",
    sortValue: (v) => v.watchMinutes,
    render: (v) => formatHours(v.watchMinutes / 60),
  },
  {
    key: "avd",
    label: "Avg view",
    align: "right",
    hint: "Average view duration",
    sortValue: (v) => v.avgViewSec,
    render: (v) => formatDuration(v.avgViewSec),
  },
  {
    key: "avp",
    label: "% viewed",
    align: "right",
    hint: "Average percentage of the video watched",
    sortValue: (v) => v.avgViewPct,
    render: (v) => (v.avgViewPct === null ? "—" : formatPercent(v.avgViewPct, 0)),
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
    key: "subs",
    label: "Subs gained",
    align: "right",
    sortValue: (v) => v.subscribersGained,
    render: (v) => formatNumber(v.subscribersGained),
  },
  {
    key: "subsPer1k",
    label: "Subs / 1k views",
    align: "right",
    hint: "How well a video turns viewers into subscribers",
    sortValue: (v) => (v.views ? (v.subscribersGained / v.views) * 1000 : null),
    render: (v) => (v.views ? ((v.subscribersGained / v.views) * 1000).toFixed(1) : "—"),
  },
  {
    key: "er",
    label: "ER",
    align: "right",
    hint: "(likes + comments + shares) ÷ views",
    sortValue: (v) => v.engagementRate,
    render: (v) => formatPercent(v.engagementRate),
  },
];

export default function YouTubeSection({ report }: { report: YouTubeReport }) {
  const t = report.totals;
  const s = report.summary;
  const netSubs = {
    current:
      t.subscribersGained.current === null
        ? null
        : t.subscribersGained.current - (t.subscribersLost.current ?? 0),
    previous:
      t.subscribersGained.previous === null
        ? null
        : t.subscribersGained.previous - (t.subscribersLost.previous ?? 0),
  };
  const formatViews = report.formats.reduce((sum, f) => sum + f.views, 0);

  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard label="Net subscribers" value={netSubs} />
        <KpiCard label="Subscribers lost" value={t.subscribersLost} lowerIsBetter />
        <KpiCard label="Views" value={t.views} format="compact" />
        <KpiCard label="Watch time" value={t.watchHours} format="hours" />
        <KpiCard label="Avg view duration" value={t.avgViewSec} format="duration" />
        <KpiCard label="Avg % viewed" value={t.avgViewPct} format="percent" pointsChange />
        <KpiCard
          label="Engaged views"
          value={t.engagedViews}
          format="compact"
          hint="Views that went past the first few seconds"
        />
        <KpiCard
          label="Engagement rate"
          value={s.engagementRate}
          format="percent"
          pointsChange
          hint="(likes + comments + shares) ÷ views"
        />
        <KpiCard label="New videos" value={s.posts} />
        <KpiCard label="Likes" value={t.likes} />
        <KpiCard label="Comments" value={t.comments} />
        <KpiCard label="Shares" value={t.shares} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title="Daily views">
          <TimeChart
            data={report.days}
            series={[{ key: "views", label: "Views", color: COLOR }]}
            kind="area"
          />
        </Panel>
        <Panel title="Net subscribers per day">
          <TimeChart
            data={report.days}
            series={[{ key: "netSubscribers", label: "Net subscribers", color: COLOR }]}
            kind="bar"
            format="number"
          />
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Panel title="Shorts vs long-form" subtitle="All views in this period">
          {report.formats.length === 0 ? (
            <p className="text-sm text-muted-foreground">Not reported for this channel.</p>
          ) : (
            <ul className="space-y-4">
              {report.formats
                .slice()
                .sort((a, b) => b.views - a.views)
                .map((f) => (
                  <li key={f.label}>
                    <div className="flex items-baseline justify-between text-sm">
                      <span className="font-medium text-foreground">{f.label}</span>
                      <span className="tabular-nums text-muted-foreground">
                        {formatPercent(formatViews ? f.views / formatViews : 0, 0)} of views
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${formatViews ? (f.views / formatViews) * 100 : 0}%`,
                          backgroundColor: COLOR,
                        }}
                      />
                    </div>
                    <p className="mt-1.5 text-xs tabular-nums text-muted-foreground">
                      {formatCompactNumber(f.views)} views · {formatHours(f.watchMinutes / 60)}{" "}
                      watched · {f.views ? formatDuration((f.watchMinutes * 60) / f.views) : "—"}{" "}
                      per view
                    </p>
                  </li>
                ))}
            </ul>
          )}
        </Panel>
        <BreakdownList title="Where views came from" items={report.trafficSources} color={COLOR} />
        <Panel title="Top YouTube searches" subtitle="Search terms that led to your videos">
          {report.searchTerms.length === 0 ? (
            <p className="text-sm text-muted-foreground">No search traffic reported.</p>
          ) : (
            <ol className="space-y-2 text-sm">
              {report.searchTerms.map((term, i) => (
                <li key={term.term} className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-foreground">
                    <span className="mr-2 tabular-nums text-muted-foreground">{i + 1}</span>
                    {term.term}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {formatCompactNumber(term.views)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>

      <Panel
        title="Videos"
        subtitle="Every video that got views in this period · numbers are for this period only"
      >
        <DataTable
          rows={report.videos}
          columns={COLUMNS}
          rowKey={(v) => v.id}
          rowHref={(v) => v.url}
          defaultSort="views"
        />
      </Panel>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        <BreakdownList title="Age" items={report.audience.age} color={COLOR} subtitle="Viewers" />
        <BreakdownList
          title="Gender"
          items={report.audience.gender}
          color={COLOR}
          subtitle="Viewers"
        />
        <BreakdownList
          title="Top countries"
          items={report.audience.country}
          color={COLOR}
          subtitle="By views"
        />
        <BreakdownList
          title="Devices"
          items={report.audience.device}
          color={COLOR}
          subtitle="By views"
        />
      </div>
    </>
  );
}
