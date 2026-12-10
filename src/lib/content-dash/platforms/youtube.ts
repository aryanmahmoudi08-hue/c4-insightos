import { Breakdown, YouTubeDay, YouTubeReport, YouTubeVideo } from "../types";
import { addTo, inWindow, toBreakdown, weightedAverage, Windows, querySpan } from "../metrics";
import { WindsorRow, latest, num, numOrNull, pct, str, QueryFn } from "../windsorClient";
import {
  buildSummary,
  byDate,
  compareField,
  dailySeries,
  emptySummary,
  engagementRate,
  splitRows,
  topBy,
} from "./shared";

const CONNECTOR = "youtube";

const DAILY_FIELDS = [
  "date",
  "views",
  "engaged_views",
  "estimated_minutes_watched",
  "average_view_duration",
  "average_view_percentage",
  "likes",
  "comments",
  "shares",
  "subscribers_gained",
  "subscribers_lost",
];

const VIDEO_FIELDS = [
  "video",
  "video_title",
  "videourl",
  "videoimage",
  "published_at",
  "views",
  "estimated_minutes_watched",
  "average_view_duration",
  "average_view_percentage",
  "likes",
  "comments",
  "shares",
  "subscribers_gained",
];

const AGE_LABELS: Record<string, string> = {
  "age13-17": "13-17",
  "age18-24": "18-24",
  "age25-34": "25-34",
  "age35-44": "35-44",
  "age45-54": "45-54",
  "age55-64": "55-64",
  "age65-": "65+",
};
const FORMAT_LABELS: Record<string, string> = {
  shorts: "Shorts",
  videoOnDemand: "Long-form",
  liveStream: "Live",
};
const TRAFFIC_LABELS: Record<string, string> = {
  YT_SEARCH: "YouTube search",
  RELATED_VIDEO: "Suggested videos",
  SHORTS: "Shorts feed",
  BROWSE: "Home & browse",
  SUBSCRIBER: "Subscriptions",
  EXT_URL: "External links",
  YT_CHANNEL: "Channel page",
  PLAYLIST: "Playlists",
  NOTIFICATION: "Notifications",
  NO_LINK_OTHER: "Direct / unknown",
  END_SCREEN: "End screens",
};

function toVideoMap(rows: WindsorRow[]): Map<string, YouTubeVideo> {
  // Rows may repeat per video (one per date); merge them, weighting the averages by views.
  const acc = new Map<string, { base: WindsorRow; rows: WindsorRow[] }>();
  for (const r of rows) {
    const id = str(r.video);
    if (!id) continue;
    const entry = acc.get(id) ?? { base: r, rows: [] };
    entry.rows.push(r);
    acc.set(id, entry);
  }
  const out = new Map<string, YouTubeVideo>();
  for (const [id, { base, rows: rs }] of Array.from(acc.entries())) {
    const views = rs.reduce((s, r) => s + num(r.views), 0);
    const likes = rs.reduce((s, r) => s + num(r.likes), 0);
    const comments = rs.reduce((s, r) => s + num(r.comments), 0);
    const shares = rs.reduce((s, r) => s + num(r.shares), 0);
    out.set(id, {
      id,
      date: str(base.published_at),
      title: str(base.video_title),
      url: str(base.videourl) ?? `https://www.youtube.com/watch?v=${id}`,
      thumbnailUrl: str(base.videoimage),
      views,
      watchMinutes: rs.reduce((s, r) => s + num(r.estimated_minutes_watched), 0),
      avgViewSec: weightedAverage(
        rs,
        (r) => numOrNull(r.average_view_duration),
        (r) => num(r.views),
      ),
      avgViewPct: weightedAverage(
        rs,
        (r) => pct(r.average_view_percentage),
        (r) => num(r.views),
      ),
      likes,
      comments,
      shares,
      subscribersGained: rs.reduce((s, r) => s + num(r.subscribers_gained), 0),
      engagementRate: engagementRate(likes + comments + shares, views),
    });
  }
  return out;
}

async function sharesBy(
  query: QueryFn,
  labelField: string,
  valueField: string,
  range: { dateFrom: string; dateTo: string },
  options: { labels?: Record<string, string>; order?: string[]; limit?: number },
  forceRefresh: boolean,
): Promise<Breakdown[]> {
  const rows = await query(CONNECTOR, [labelField, valueField], { ...range, forceRefresh });
  const totals = new Map<string, number>();
  for (const r of rows) {
    const raw = str(r[labelField]);
    addTo(totals, raw ? (options.labels?.[raw] ?? raw) : null, num(r[valueField]));
  }
  return toBreakdown(totals, options);
}

export async function fetchYouTube(
  query: QueryFn,
  w: Windows,
  forceRefresh = false,
): Promise<YouTubeReport> {
  const span = querySpan(w);
  const current = { dateFrom: w.currentFrom, dateTo: w.currentTo };
  const previous = { dateFrom: w.previousFrom, dateTo: w.previousTo };

  const [dailyRaw, channelRows, currentVideoRows, previousVideoRows] = await Promise.all([
    query(CONNECTOR, DAILY_FIELDS, { ...span, forceRefresh }),
    query(CONNECTOR, ["date", "channel_title", "subscriber_count"], { ...current, forceRefresh }),
    query(CONNECTOR, VIDEO_FIELDS, { ...current, forceRefresh }),
    w.hasPrevious
      ? query(CONNECTOR, VIDEO_FIELDS, { ...previous, forceRefresh })
      : Promise.resolve([]),
  ]);
  const dailyRows = byDate(dailyRaw);
  if (dailyRows.length === 0 && currentVideoRows.length === 0) return notConnected();

  const [formatRows, trafficSources, searchRows, age, gender, country, device] = await Promise.all([
    query(CONNECTOR, ["creator_content_type", "views", "estimated_minutes_watched"], {
      ...current,
      forceRefresh,
    }).catch(() => [] as WindsorRow[]),
    sharesBy(
      query,
      "traffic_source",
      "views",
      current,
      { labels: TRAFFIC_LABELS, limit: 6 },
      forceRefresh,
    ).catch(() => []),
    query(CONNECTOR, ["traffic_source", "traffic_source_detail", "views"], {
      ...current,
      forceRefresh,
    }).catch(() => [] as WindsorRow[]),
    sharesBy(
      query,
      "viewer_age_group",
      "viewer_percentage",
      current,
      { labels: AGE_LABELS, order: Object.values(AGE_LABELS) },
      forceRefresh,
    ).catch(() => []),
    sharesBy(
      query,
      "viewer_gender",
      "viewer_percentage",
      current,
      { labels: { female: "Women", male: "Men", user_specified: "Other" } },
      forceRefresh,
    ).catch(() => []),
    sharesBy(query, "country", "views", current, { limit: 6 }, forceRefresh).catch(() => []),
    sharesBy(
      query,
      "device_type",
      "views",
      current,
      { labels: { MOBILE: "Mobile", DESKTOP: "Desktop", TABLET: "Tablet", TV: "TV" } },
      forceRefresh,
    ).catch(() => []),
  ]);

  const daySplit = splitRows(dailyRows, w);
  const days: YouTubeDay[] = dailyRows.map((r) => ({
    date: String(r.date),
    views: num(r.views),
    watchMinutes: num(r.estimated_minutes_watched),
    netSubscribers: num(r.subscribers_gained) - num(r.subscribers_lost),
  }));

  const views = compareField(daySplit, "views");
  const watchMinutes = compareField(daySplit, "estimated_minutes_watched");
  const avgOver = (rows: WindsorRow[], field: string, asPct = false) =>
    weightedAverage(
      rows,
      (r) => (asPct ? pct(r[field]) : numOrNull(r[field])),
      (r) => num(r.views),
    );
  const totals: YouTubeReport["totals"] = {
    views,
    engagedViews: compareField(daySplit, "engaged_views"),
    watchHours: {
      current: watchMinutes.current === null ? null : watchMinutes.current / 60,
      previous: watchMinutes.previous === null ? null : watchMinutes.previous / 60,
    },
    avgViewSec: {
      current: avgOver(daySplit.current, "average_view_duration"),
      previous: avgOver(daySplit.previous, "average_view_duration"),
    },
    avgViewPct: {
      current: avgOver(daySplit.current, "average_view_percentage", true),
      previous: avgOver(daySplit.previous, "average_view_percentage", true),
    },
    likes: compareField(daySplit, "likes"),
    comments: compareField(daySplit, "comments"),
    shares: compareField(daySplit, "shares"),
    subscribersGained: compareField(daySplit, "subscribers_gained"),
    subscribersLost: compareField(daySplit, "subscribers_lost"),
  };

  const currentVideos = Array.from(toVideoMap(currentVideoRows).values()).sort(
    (a, b) => b.views - a.views,
  );
  const previousVideos = Array.from(toVideoMap(previousVideoRows).values());
  const publishedIn = (v: YouTubeVideo, from: string, to: string) => inWindow(v.date, from, to);
  const newCurrent = currentVideos.filter((v) => publishedIn(v, w.currentFrom, w.currentTo));
  const newPrevious = previousVideos.filter((v) => publishedIn(v, w.previousFrom, w.previousTo));

  const formatTotals = new Map<string, { views: number; watchMinutes: number }>();
  for (const r of formatRows) {
    const raw = str(r.creator_content_type);
    if (!raw) continue;
    const label = FORMAT_LABELS[raw] ?? raw;
    const t = formatTotals.get(label) ?? { views: 0, watchMinutes: 0 };
    t.views += num(r.views);
    t.watchMinutes += num(r.estimated_minutes_watched);
    formatTotals.set(label, t);
  }

  const termTotals = new Map<string, number>();
  for (const r of searchRows)
    if (str(r.traffic_source) === "YT_SEARCH")
      addTo(termTotals, str(r.traffic_source_detail), num(r.views));
  const searchTerms = Array.from(termTotals.entries())
    .map(([term, v]) => ({ term, views: v }))
    .sort((a, b) => b.views - a.views)
    .slice(0, 8);

  const top = topBy(currentVideos, (v) => v.views);
  const subsNet = {
    current: (totals.subscribersGained.current ?? 0) - (totals.subscribersLost.current ?? 0),
    previous: (totals.subscribersGained.previous ?? 0) - (totals.subscribersLost.previous ?? 0),
  };

  return {
    platform: "youtube",
    status: "ok",
    sample: false,
    accountName: channelRows.map((r) => str(r.channel_title)).find(Boolean) ?? null,
    summary: buildSummary({
      followers: latest(channelRows, "subscriber_count"),
      newFollowers: subsNet,
      views,
      viewsLabel: "Views",
      engagements: compareField(daySplit, "likes", "comments", "shares"),
      posts: { current: newCurrent.length, previous: newPrevious.length },
      contentViews: {
        current: newCurrent.reduce((s, v) => s + v.views, 0),
        previous: newPrevious.reduce((s, v) => s + v.views, 0),
      },
      linkClicks: { current: null, previous: null },
      watchHours: totals.watchHours,
      topContent: top
        ? {
            title: top.title ?? "Untitled video",
            url: top.url,
            thumbnailUrl: top.thumbnailUrl,
            views: top.views,
          }
        : null,
    }),
    daily: dailySeries(days, (d) => d.views, w),
    totals,
    days: days.filter((d) => inWindow(d.date, w.currentFrom, w.currentTo)),
    videos: currentVideos,
    formats: Array.from(formatTotals.entries()).map(([label, t]) => ({ label, ...t })),
    trafficSources,
    searchTerms,
    audience: { age, gender, country, device },
    fetchedAt: new Date().toISOString(),
  };
}

export function notConnected(): YouTubeReport {
  const none = { current: null, previous: null };
  return {
    platform: "youtube",
    status: "not_connected",
    sample: false,
    accountName: null,
    summary: emptySummary("Views"),
    daily: [],
    totals: {
      views: none,
      engagedViews: none,
      watchHours: none,
      avgViewSec: none,
      avgViewPct: none,
      likes: none,
      comments: none,
      shares: none,
      subscribersGained: none,
      subscribersLost: none,
    },
    days: [],
    videos: [],
    formats: [],
    trafficSources: [],
    searchTerms: [],
    audience: { age: [], gender: [], country: [], device: [] },
    fetchedAt: new Date().toISOString(),
  };
}
