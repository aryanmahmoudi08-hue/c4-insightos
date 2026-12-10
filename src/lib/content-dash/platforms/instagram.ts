import { InstagramDay, InstagramPost, InstagramReport, InstagramStory } from "../types";
import {
  addTo,
  compareRatio,
  inWindow,
  splitWindows,
  toBreakdown,
  weightedAverage,
  querySpan,
  Windows,
} from "../metrics";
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

const CONNECTOR = "instagram";

const ACCOUNT_FIELDS = [
  "date",
  "account_name",
  "followers_count",
  "views",
  "reach",
  "follower_count",
  "total_interactions",
  "accounts_engaged",
  "saves",
  "shares",
  "profile_views_1d",
  "website_clicks_1d",
  "profile_links_taps",
  "reach_followers",
  "reach_non_followers",
];

const POST_FIELDS = [
  "date",
  "media_id",
  "media_caption",
  "media_permalink",
  "media_thumbnail_url",
  "media_url",
  "media_type",
  "media_product_type",
  "media_views",
  "media_reach",
  "media_like_count",
  "media_comments_count",
  "media_saved",
  "media_shares",
  "media_reposts",
  "media_follows",
  "media_profile_visits",
  "media_reel_avg_watch_time",
  "media_reel_total_watch_time",
  "media_reel_skip_rate",
];

const STORY_FIELDS = [
  "story_id",
  "story_timestamp",
  "story_thumbnail_url",
  "story_views",
  "story_reach",
  "story_replies",
  "story_shares",
  "story_taps_forward",
  "story_taps_back",
  "story_exits",
];

const AGE_ORDER = ["13-17", "18-24", "25-34", "35-44", "45-54", "55-64", "65+"];

function postType(row: WindsorRow): string {
  const product = str(row.media_product_type)?.toUpperCase();
  const type = str(row.media_type)?.toUpperCase();
  if (product === "REELS" || product === "REEL" || type === "REEL") return "REEL";
  if (type === "CAROUSEL_ALBUM") return "CAROUSEL";
  return type ?? "POST";
}

function toPost(row: WindsorRow): InstagramPost {
  const views = num(row.media_views ?? row.media_plays);
  const likes = num(row.media_like_count);
  const comments = num(row.media_comments_count);
  const saves = num(row.media_saved);
  const shares = num(row.media_shares);
  const avgMs = numOrNull(row.media_reel_avg_watch_time);
  const totalMs = numOrNull(row.media_reel_total_watch_time);
  return {
    id: str(row.media_id) ?? crypto.randomUUID(),
    date: str(row.date),
    caption: str(row.media_caption),
    url: str(row.media_permalink),
    thumbnailUrl: str(row.media_thumbnail_url) ?? str(row.media_url),
    type: postType(row),
    views,
    reach: num(row.media_reach),
    likes,
    comments,
    saves,
    shares,
    reposts: num(row.media_reposts),
    follows: numOrNull(row.media_follows),
    profileVisits: numOrNull(row.media_profile_visits),
    avgWatchSec: avgMs === null ? null : avgMs / 1000,
    totalWatchSec: totalMs === null ? null : totalMs / 1000,
    skipRate: pct(row.media_reel_skip_rate),
    engagementRate: engagementRate(likes + comments + saves + shares, views),
  };
}

function toStory(row: WindsorRow): InstagramStory {
  return {
    id: str(row.story_id) ?? crypto.randomUUID(),
    postedAt: str(row.story_timestamp),
    thumbnailUrl: str(row.story_thumbnail_url),
    views: num(row.story_views),
    reach: num(row.story_reach),
    replies: num(row.story_replies),
    shares: num(row.story_shares),
    tapsForward: num(row.story_taps_forward),
    tapsBack: num(row.story_taps_back),
    exits: num(row.story_exits),
  };
}

async function audienceBreakdown(
  query: QueryFn,
  nameField: string,
  sizeField: string,
  range: { dateFrom: string; dateTo: string },
  options: { order?: string[]; limit?: number; label?: (raw: string) => string },
  forceRefresh: boolean,
) {
  const rows = await query(CONNECTOR, ["date", nameField, sizeField], { ...range, forceRefresh });
  const lastDate = rows.reduce((max, r) => {
    const d = str(r.date) ?? "";
    return d > max ? d : max;
  }, "");
  const totals = new Map<string, number>();
  for (const r of rows) {
    if ((str(r.date) ?? "") !== lastDate) continue;
    const raw = str(r[nameField]);
    addTo(totals, raw && options.label ? options.label(raw) : raw, num(r[sizeField]));
  }
  return toBreakdown(totals, options);
}

const genderLabel = (g: string) =>
  g.startsWith("F") ? "Women" : g.startsWith("M") ? "Men" : "Other";

export async function fetchInstagram(
  query: QueryFn,
  w: Windows,
  forceRefresh = false,
): Promise<InstagramReport> {
  const span = querySpan(w);

  const [accountRows, postRows] = await Promise.all([
    query(CONNECTOR, ACCOUNT_FIELDS, { ...span, forceRefresh }),
    query(CONNECTOR, POST_FIELDS, { ...span, forceRefresh }),
  ]);

  const accountName = accountRows.map((r) => str(r.account_name)).find(Boolean) ?? null;
  const followers = latest(accountRows, "followers_count");
  const dailyRows = byDate(accountRows);

  if (dailyRows.length === 0 && postRows.length === 0) {
    return notConnected();
  }

  // Optional pieces: a failure here shouldn't take the whole section down.
  const audienceRange = { dateFrom: w.currentFrom, dateTo: w.currentTo };
  const [age, gender, country, city, storyRows] = await Promise.all([
    audienceBreakdown(
      query,
      "audience_age_name",
      "audience_age_size",
      audienceRange,
      { order: AGE_ORDER },
      forceRefresh,
    ).catch(() => []),
    audienceBreakdown(
      query,
      "audience_gender_name",
      "audience_gender_size",
      audienceRange,
      { label: genderLabel },
      forceRefresh,
    ).catch(() => []),
    audienceBreakdown(
      query,
      "audience_country_name",
      "audience_country_size",
      audienceRange,
      { limit: 6 },
      forceRefresh,
    ).catch(() => []),
    audienceBreakdown(
      query,
      "city",
      "audience_city_size",
      audienceRange,
      { limit: 6 },
      forceRefresh,
    ).catch(() => []),
    query(CONNECTOR, STORY_FIELDS, { datePreset: "last_3d", forceRefresh }).catch(
      () => [] as WindsorRow[],
    ),
  ]);

  const daySplit = splitRows(dailyRows, w);
  const allPosts = postRows.map(toPost).sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  const postSplit = splitWindows(allPosts, (p) => p.date, w);
  const now = Date.now();
  const activeStories = storyRows.map(toStory).filter((s) => {
    const t = s.postedAt ? new Date(s.postedAt).getTime() : NaN;
    return Number.isFinite(t) && now - t <= 24 * 60 * 60 * 1000;
  });

  const days: InstagramDay[] = dailyRows.map((r) => ({
    date: String(r.date),
    views: num(r.views),
    reach: num(r.reach),
    newFollowers: num(r.follower_count),
    interactions: num(r.total_interactions),
  }));

  const views = compareField(daySplit, "views");
  const reach = compareField(daySplit, "reach");
  const nonFollowerReach = compareField(daySplit, "reach_non_followers");
  const totals: InstagramReport["totals"] = {
    views,
    reach,
    nonFollowerReachShare: compareRatio(
      nonFollowerReach,
      compareField(daySplit, "reach_followers", "reach_non_followers"),
    ),
    accountsEngaged: compareField(daySplit, "accounts_engaged"),
    interactions: compareField(daySplit, "total_interactions"),
    saves: compareField(daySplit, "saves"),
    shares: compareField(daySplit, "shares"),
    profileViews: compareField(daySplit, "profile_views_1d"),
    websiteClicks: compareField(daySplit, "website_clicks_1d"),
    newFollowers: compareField(daySplit, "follower_count"),
  };

  const currentPosts = postSplit.current;
  const reels = currentPosts.filter((p) => p.type === "REEL");
  const totalPostViews = currentPosts.reduce((s, p) => s + p.views, 0);
  const top = topBy(currentPosts, (p) => p.views);
  const watchSec = compareItems(postSplit, (p) => p.totalWatchSec ?? 0);

  return {
    platform: "instagram",
    status: "ok",
    sample: false,
    accountName,
    summary: buildSummary({
      followers,
      newFollowers: totals.newFollowers,
      views,
      viewsLabel: "Views",
      engagements: totals.interactions,
      posts: countItems(postSplit),
      contentViews: compareItems(postSplit, (p) => p.views),
      linkClicks: compareField(daySplit, "website_clicks_1d", "profile_links_taps"),
      watchHours: {
        current: (watchSec.current ?? 0) / 3600,
        previous: (watchSec.previous ?? 0) / 3600,
      },
      topContent: top
        ? {
            title: top.caption ?? "Untitled post",
            url: top.url,
            thumbnailUrl: top.thumbnailUrl,
            views: top.views,
          }
        : null,
    }),
    daily: dailySeries(days, (d) => d.views, w),
    totals,
    reels: {
      count: reels.length,
      avgWatchSec: weightedAverage(
        reels,
        (p) => p.avgWatchSec,
        (p) => p.views,
      ),
      avgSkipRate: weightedAverage(
        reels,
        (p) => p.skipRate,
        (p) => p.views,
      ),
      viewsShare:
        totalPostViews > 0 ? reels.reduce((s, p) => s + p.views, 0) / totalPostViews : null,
    },
    days: days.filter((d) => inWindow(d.date, w.currentFrom, w.currentTo)),
    posts: currentPosts,
    activeStories,
    audience: { age, gender, country, city },
    fetchedAt: new Date().toISOString(),
  };
}

export function notConnected(): InstagramReport {
  return {
    platform: "instagram",
    status: "not_connected",
    sample: false,
    accountName: null,
    summary: emptySummary("Views"),
    daily: [],
    totals: {
      views: { current: null, previous: null },
      reach: { current: null, previous: null },
      nonFollowerReachShare: { current: null, previous: null },
      accountsEngaged: { current: null, previous: null },
      interactions: { current: null, previous: null },
      saves: { current: null, previous: null },
      shares: { current: null, previous: null },
      profileViews: { current: null, previous: null },
      websiteClicks: { current: null, previous: null },
      newFollowers: { current: null, previous: null },
    },
    reels: { count: 0, avgWatchSec: null, avgSkipRate: null, viewsShare: null },
    days: [],
    posts: [],
    activeStories: [],
    audience: { age: [], gender: [], country: [], city: [] },
    fetchedAt: new Date().toISOString(),
  };
}
