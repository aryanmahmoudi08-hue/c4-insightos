import { LinkedInPost, LinkedInReport } from "@/lib/content-dash/types";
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

const COLOR = CHANNEL_BY_ID.linkedin.color;

const TYPE_LABEL: Record<string, string> = {
  text: "Text",
  image: "Image",
  multiImage: "Multi-image",
  document: "Document / carousel",
  video: "Video",
  article: "Article / link",
  poll: "Poll",
  post: "Post",
};

const COLUMNS: Column<LinkedInPost>[] = [
  {
    key: "post",
    label: "Post",
    render: (p) => (
      <span className="flex items-center gap-2.5">
        <Thumb src={p.thumbnailUrl} alt="" color={COLOR} />
        <span className="max-w-[240px] text-foreground">{truncate(p.text, 70)}</span>
      </span>
    ),
  },
  {
    key: "date",
    label: "Published",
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
    key: "imp",
    label: "Impressions",
    align: "right",
    sortValue: (p) => p.impressions,
    render: (p) => formatNumber(p.impressions),
  },
  {
    key: "uniq",
    label: "Unique",
    align: "right",
    hint: "Unique impressions",
    sortValue: (p) => p.uniqueImpressions,
    render: (p) => formatNumber(p.uniqueImpressions),
  },
  {
    key: "clicks",
    label: "Clicks",
    align: "right",
    sortValue: (p) => p.clicks,
    render: (p) => formatNumber(p.clicks),
  },
  {
    key: "ctr",
    label: "CTR",
    align: "right",
    hint: "Clicks ÷ impressions",
    sortValue: (p) => p.ctr,
    render: (p) => formatPercent(p.ctr, 2),
  },
  {
    key: "likes",
    label: "Reactions",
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
    key: "shares",
    label: "Reposts",
    align: "right",
    sortValue: (p) => p.shares,
    render: (p) => formatNumber(p.shares),
  },
  {
    key: "video",
    label: "Video views",
    align: "right",
    sortValue: (p) => p.videoViews,
    render: (p) => formatValue(p.videoViews, "number"),
  },
  {
    key: "watch",
    label: "Watch time",
    align: "right",
    sortValue: (p) => p.videoWatchSec,
    render: (p) => formatDuration(p.videoWatchSec),
  },
  {
    key: "er",
    label: "ER",
    align: "right",
    hint: "(clicks + reactions + comments + reposts) ÷ impressions",
    sortValue: (p) => p.engagementRate,
    render: (p) => formatPercent(p.engagementRate),
  },
];

export default function LinkedInSection({ report }: { report: LinkedInReport }) {
  const t = report.totals;
  const d = report.followerDemographics;

  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <KpiCard label="New followers" value={t.newFollowers} />
        <KpiCard label="Impressions" value={t.impressions} format="compact" />
        <KpiCard label="Unique impressions" value={t.uniqueImpressions} format="compact" />
        <KpiCard label="Clicks" value={t.clicks} />
        <KpiCard label="Click-through rate" value={t.ctr} format="percent" pointsChange />
        <KpiCard
          label="Engagement rate"
          value={t.engagementRate}
          format="percent"
          pointsChange
          hint="(clicks + reactions + comments + reposts) ÷ impressions"
        />
        <KpiCard label="Reactions" value={t.likes} />
        <KpiCard label="Comments" value={t.comments} />
        <KpiCard label="Reposts" value={t.shares} />
        <KpiCard label="Page views" value={t.pageViews} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title="Daily impressions">
          <TimeChart
            data={report.days}
            series={[{ key: "impressions", label: "Impressions", color: COLOR }]}
            kind="area"
          />
        </Panel>
        <Panel title="New followers per day">
          <TimeChart
            data={report.days}
            series={[{ key: "newFollowers", label: "New followers", color: COLOR }]}
            kind="bar"
            format="number"
          />
        </Panel>
      </div>

      <Panel
        title="Which post type works"
        subtitle="Average per post with activity in this period · bold = best"
      >
        <FormatTable
          items={report.posts.filter((p) => p.date !== null)}
          groupOf={(p) => TYPE_LABEL[p.type] ?? p.type}
          color={COLOR}
          metrics={[
            { label: "Impressions", format: "compact", value: (p) => p.impressions },
            { label: "Clicks", format: "number", value: (p) => p.clicks },
            { label: "CTR", format: "percent", value: (p) => p.ctr },
            { label: "Reactions", format: "number", value: (p) => p.likes },
            { label: "Comments", format: "number", value: (p) => p.comments },
            { label: "ER", format: "percent", value: (p) => p.engagementRate },
          ]}
        />
      </Panel>

      <Panel
        title="Posts"
        subtitle="Posts with activity in this period · numbers are for this period only"
      >
        <DataTable
          rows={report.posts}
          columns={COLUMNS}
          rowKey={(p) => p.id}
          rowHref={(p) => p.url}
          defaultSort="date"
        />
      </Panel>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-5">
        <BreakdownList title="Industry" items={d.industry} color={COLOR} subtitle="Followers" />
        <BreakdownList title="Job function" items={d.function} color={COLOR} subtitle="Followers" />
        <BreakdownList title="Seniority" items={d.seniority} color={COLOR} subtitle="Followers" />
        <BreakdownList
          title="Company size"
          items={d.companySize}
          color={COLOR}
          subtitle="Followers"
        />
        <BreakdownList title="Country" items={d.country} color={COLOR} subtitle="Followers" />
      </div>
    </>
  );
}
