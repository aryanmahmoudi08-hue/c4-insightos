import { Breakdown, TikTokDay, TikTokReport, TikTokVideo } from "../types";
import { addTo, inWindow, splitWindows, toBreakdown, querySpan, Windows } from "../metrics";
import { WindsorRow, latest, num, numOrNull, pct, str, QueryFn } from "../windsorClient";
import {
  buildSummary,
  byDate,
  compareField,
  compareItems,
  countItems,
  dailySeries,
  emptySummary,
  engagementRate,
  splitRows,
  topBy,
} from "./shared";

const CONNECTOR = "tiktok_organic";

const ACCOUNT_FIELDS = [
  "date",
  "display_name",
  "username",
  "total_followers_count",
  "video_views",
  "profile_views",
  "likes",
  "comments",
  "shares",
  "engaged_audience",
  "daily_total_followers",
  "daily_lost_followers",
  "bio_link_clicks",
  "lead_submissions",
];

const VIDEO_FIELDS = [
  "date",
  "video_id",
  "video_caption",
  "video_share_url",
  "video_thumbnail_url",
  "video_duration",
  "video_views_count",
  "video_reach",
  "video_likes",
  "video_comments",
  "video_shares",
  "video_favorites",
  "video_average_time_watched",
  "video_full_watched_rate",
  "video_total_time_watched",
  "video_new_followers",
  "video_profile_views",
];

const AGE_ORDER = ["18-24", "25-34", "35-44", "45-54", "55+"];

const SOURCE_LABELS: Record<string, string> = {
  For_You: "For You feed",
  FOR_YOU: "For You feed",
  Follow: "Following feed",
  FOLLOW: "Following feed",
  Hashtag: "Hashtags",
  Personal_Profile: "Your profile",
  PERSONAL_PROFILE: "Your profile",
  Search: "Search",
  SEARCH: "Search",
  Sound: "Sounds",
};

const VIEWER_TYPE_LABELS: Record<string, string> = {
  NEW_VIEWER: "New viewers",
  RETURN_VIEWER: "Returning viewers",
};

function toVideo(row: WindsorRow): TikTokVideo {
  const views = num(row.video_views_count);
  const likes = num(row.video_likes);
  const comments = num(row.video_comments);
  const shares = num(row.video_shares);
  const saves = num(row.video_favorites);
  return {
    id: str(row.video_id) ?? crypto.randomUUID(),
    date: str(row.date),
    caption: str(row.video_caption),
    url: str(row.video_share_url),
    thumbnailUrl: str(row.video_thumbnail_url),
    durationSec: numOrNull(row.video_duration),
    views,
    reach: num(row.video_reach),
    likes,
    comments,
    shares,
    saves,
    avgWatchSec: numOrNull(row.video_average_time_watched),
    fullWatchRate: pct(row.video_full_watched_rate),
    totalWatchSec: numOrNull(row.video_total_time_watched),
    newFollowers: num(row.video_new_followers),
    profileViews: num(row.video_profile_views),
    engagementRate: engagementRate(likes + comments + shares + saves, views),
  };
}

/** Latest-date percentage rows (label, percentage) -> breakdown. */
async function latestShares(
  query: QueryFn,
  labelField: string,
  pctField: string,
  range: { dateFrom: string; dateTo: string },
  options: { order?: string[]; limit?: number },
  forceRefresh: boolean,
): Promise<Breakdown[]> {
  const rows = await query(CONNECTOR, ["date", labelField, pctField], { ...range, forceRefresh });
  const last = rows.reduce((m, r) => ((str(r.date) ?? "") > m ? (str(r.date) ?? "") : m), "");
  const totals = new Map<string, number>();
  for (const r of rows)
    if ((str(r.date) ?? "") === last) addTo(totals, str(r[labelField]), num(r[pctField]));
  return toBreakdown(totals, options);
}

/** Per-video percentage rows, weighted by each video's views. */
async function viewWeightedShares(
  query: QueryFn,
  labelField: string,
  pctField: string,
  videos: TikTokVideo[],
  range: { dateFrom: string; dateTo: string },
  labels: Record<string, string>,
  only: string[] | null,
  forceRefresh: boolean,
): Promise<Breakdown[]> {
  const rows = await query(CONNECTOR, ["date", "video_id", labelField, pctField], {
    ...range,
    forceRefresh,
  });
  const viewsById = new Map(videos.map((v) => [v.id, v.views]));
  const totals = new Map<string, number>();
  for (const r of rows) {
    const raw = str(r[labelField]);
    if (!raw || (only && !only.includes(raw))) continue;
    const share = num(r[pctField]); // scale-free: toBreakdown normalises the weighted totals
    addTo(
      totals,
      labels[raw] ?? raw.replace(/_/g, " "),
      share * (viewsById.get(str(r.video_id) ?? "") ?? 0),
    );
  }
  return toBreakdown(totals, { limit: 6 });
}

export async function fetchTikTok(
  query: QueryFn,
  w: Windows,
  forceRefresh = false,
): Promise<TikTokReport> {
  const span = querySpan(w);
  const current = { dateFrom: w.currentFrom, dateTo: w.currentTo };

  const [accountRows, videoRows] = await Promise.all([
    query(CONNECTOR, ACCOUNT_FIELDS, { ...span, forceRefresh }),
    query(CONNECTOR, VIDEO_FIELDS, { ...span, forceRefresh }),
  ]);
  const dailyRows = byDate(accountRows);
  if (dailyRows.length === 0 && videoRows.length === 0) return notConnected();

  const accountName =
    accountRows.map((r) => str(r.display_name) ?? str(r.username)).find(Boolean) ?? null;
  const followers = latest(accountRows, "total_followers_count");
  const daySplit = splitRows(dailyRows, w);
  const allVideos = videoRows
    .map(toVideo)
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  const videoSplit = splitWindows(allVideos, (v) => v.date, w);
  const videos = videoSplit.current;

  const [age, gender, country, city, activityRows, trafficSources, viewerTypes] = await Promise.all(
    [
      latestShares(
        query,
        "audience_ages_age",
        "audience_ages_percentage",
        current,
        { order: AGE_ORDER },
        forceRefresh,
      ).catch(() => []),
      latestShares(
        query,
        "audience_genders_gender",
        "audience_genders_percentage",
        current,
        {},
        forceRefresh,
      ).catch(() => []),
      latestShares(
        query,
        "audience_countries_country",
        "audience_countries_percentage",
        current,
        { limit: 6 },
        forceRefresh,
      ).catch(() => []),
      latestShares(
        query,
        "audience_cities_city_name",
        "audience_cities_percentage",
        current,
        { limit: 6 },
        forceRefresh,
      ).catch(() => []),
      query(CONNECTOR, ["date", "audience_activity_hour", "audience_activity_count"], {
        ...current,
        forceRefresh,
      }).catch(() => [] as WindsorRow[]),
      viewWeightedShares(
        query,
        "video_impression_sources_impression_source",
        "video_impression_sources_percentage",
        videos,
        current,
        SOURCE_LABELS,
        null,
        forceRefresh,
      ).catch(() => []),
      viewWeightedShares(
        query,
        "video_audience_types_type",
        "video_audience_types_percentage",
        videos,
        current,
        VIEWER_TYPE_LABELS,
        ["NEW_VIEWER", "RETURN_VIEWER"],
        forceRefresh,
      ).catch(() => []),
    ],
  );

  const hourTotals = new Array(24).fill(0) as number[];
  for (const r of activityRows) {
    const hour = Number(str(r.audience_activity_hour));
    if (Number.isInteger(hour) && hour >= 0 && hour < 24)
      hourTotals[hour] += num(r.audience_activity_count);
  }
  const peak = Math.max(...hourTotals);
  const activeHours = peak > 0 ? hourTotals.map((v, hour) => ({ hour, level: v / peak })) : [];

  const days: TikTokDay[] = dailyRows.map((r) => ({
    date: String(r.date),
    views: num(r.video_views),
    profileViews: num(r.profile_views),
    newFollowers: num(r.daily_total_followers),
  }));

  const totals: TikTokReport["totals"] = {
    views: compareField(daySplit, "video_views"),
    profileViews: compareField(daySplit, "profile_views"),
    likes: compareField(daySplit, "likes"),
    comments: compareField(daySplit, "comments"),
    shares: compareField(daySplit, "shares"),
    engagedAudience: compareField(daySplit, "engaged_audience"),
    newFollowers: compareField(daySplit, "daily_total_followers"),
    lostFollowers: compareField(daySplit, "daily_lost_followers"),
    bioLinkClicks: compareField(daySplit, "bio_link_clicks"),
    leadSubmissions: compareField(daySplit, "lead_submissions"),
  };
  const top = topBy(videos, (v) => v.views);
  const watch = compareItems(videoSplit, (v) => v.totalWatchSec ?? 0);

  return {
    platform: "tiktok",
    status: "ok",
    sample: false,
    accountName,
    summary: buildSummary({
      followers,
      newFollowers: totals.newFollowers,
      views: totals.views,
      viewsLabel: "Views",
      engagements: compareField(daySplit, "likes", "comments", "shares"),
      posts: countItems(videoSplit),
      contentViews: compareItems(videoSplit, (v) => v.views),
      linkClicks: totals.bioLinkClicks,
      watchHours: { current: (watch.current ?? 0) / 3600, previous: (watch.previous ?? 0) / 3600 },
      topContent: top
        ? {
            title: top.caption ?? "Untitled video",
            url: top.url,
            thumbnailUrl: top.thumbnailUrl,
            views: top.views,
          }
        : null,
    }),
    daily: dailySeries(days, (d) => d.views, w),
    totals,
    days: days.filter((d) => inWindow(d.date, w.currentFrom, w.currentTo)),
    videos,
    trafficSources,
    viewerTypes,
    activeHours,
    audience: { age, gender, country, city },
    fetchedAt: new Date().toISOString(),
  };
}

export function notConnected(): TikTokReport {
  const none = { current: null, previous: null };
  return {
    platform: "tiktok",
    status: "not_connected",
    sample: false,
    accountName: null,
    summary: emptySummary("Views"),
    daily: [],
    totals: {
      views: none,
      profileViews: none,
      likes: none,
      comments: none,
      shares: none,
      engagedAudience: none,
      newFollowers: none,
      lostFollowers: none,
      bioLinkClicks: none,
      leadSubmissions: none,
    },
    days: [],
    videos: [],
    trafficSources: [],
    viewerTypes: [],
    activeHours: [],
    audience: { age: [], gender: [], country: [], city: [] },
    fetchedAt: new Date().toISOString(),
  };
}
