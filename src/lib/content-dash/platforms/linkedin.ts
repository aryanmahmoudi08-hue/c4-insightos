import { Breakdown, LinkedInDay, LinkedInPost, LinkedInReport } from "../types";
import { addTo, compareRatio, inWindow, toBreakdown, Windows, querySpan } from "../metrics";
import { WindsorRow, latest, num, numOrNull, str, QueryFn } from "../windsorClient";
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

/** Windsor's LinkedIn Organic connector reads company pages only; personal-profile posts are not available. */
const CONNECTOR = "linkedin_organic";

const DAILY_FIELDS = [
  "date",
  "organization_name",
  "organization_follower_count",
  "account_analytics_impression_count",
  "account_analytics_unique_impressions_count",
  "account_analytics_click_count",
  "account_analytics_like_count",
  "account_analytics_comment_count",
  "account_analytics_share_count",
  "followers_gain_organic",
  "followers_gain_paid",
  "all_page_views",
];

const POST_FIELDS = [
  "date",
  "post_id",
  "share_published_time",
  "share_text",
  "share_title",
  "share_post_type",
  "share_image_url",
  "share_impression_count",
  "share_unique_impressions_count",
  "share_clicks_count",
  "share_like_count",
  "share_comment_count",
  "share_count",
  "share_video_views",
  "share_video_watch_time",
];

function toPosts(rows: WindsorRow[]): LinkedInPost[] {
  const groups = new Map<string, WindsorRow[]>();
  for (const r of rows) {
    const id = str(r.post_id);
    if (!id) continue;
    groups.set(id, [...(groups.get(id) ?? []), r]);
  }
  return Array.from(groups.entries()).map(([id, rs]) => {
    const base = rs[0];
    const total = (f: string) => rs.reduce((s, r) => s + num(r[f]), 0);
    const anyNum = (f: string) => (rs.some((r) => numOrNull(r[f]) !== null) ? total(f) : null);
    const impressions = total("share_impression_count");
    const clicks = total("share_clicks_count");
    const likes = total("share_like_count");
    const comments = total("share_comment_count");
    const shares = total("share_count");
    const watchMs = anyNum("share_video_watch_time");
    return {
      id,
      date: str(base.share_published_time),
      text: str(base.share_text) ?? str(base.share_title),
      url: id.startsWith("urn:") ? `https://www.linkedin.com/feed/update/${id}` : null,
      thumbnailUrl: str(base.share_image_url),
      type: str(base.share_post_type) ?? "post",
      impressions,
      uniqueImpressions: total("share_unique_impressions_count"),
      clicks,
      likes,
      comments,
      shares,
      ctr: impressions > 0 ? clicks / impressions : 0,
      engagementRate: engagementRate(clicks + likes + comments + shares, impressions),
      videoViews: anyNum("share_video_views"),
      videoWatchSec: watchMs === null ? null : watchMs / 1000,
    };
  });
}

async function followerBreakdown(
  query: QueryFn,
  labelField: string,
  countField: string,
  range: { dateFrom: string; dateTo: string },
  forceRefresh: boolean,
): Promise<Breakdown[]> {
  const rows = await query(CONNECTOR, [labelField, countField], { ...range, forceRefresh });
  const totals = new Map<string, number>();
  for (const r of rows) addTo(totals, str(r[labelField]), num(r[countField]));
  return toBreakdown(totals, { limit: 6 });
}

export async function fetchLinkedIn(
  query: QueryFn,
  w: Windows,
  forceRefresh = false,
): Promise<LinkedInReport> {
  const span = querySpan(w);
  const current = { dateFrom: w.currentFrom, dateTo: w.currentTo };
  const previous = { dateFrom: w.previousFrom, dateTo: w.previousTo };

  const [dailyRaw, currentPostRows, previousPostRows] = await Promise.all([
    query(CONNECTOR, DAILY_FIELDS, { ...span, forceRefresh }),
    query(CONNECTOR, POST_FIELDS, { ...current, forceRefresh }),
    w.hasPrevious
      ? query(CONNECTOR, POST_FIELDS, { ...previous, forceRefresh })
      : Promise.resolve([]),
  ]);
  const dailyRows = byDate(dailyRaw);
  if (dailyRows.length === 0 && currentPostRows.length === 0) return notConnected();

  const [industry, fn, seniority, companySize, country] = await Promise.all([
    followerBreakdown(
      query,
      "industry_follower_type",
      "industry_follower_counts",
      current,
      forceRefresh,
    ).catch(() => []),
    followerBreakdown(
      query,
      "function_follower_type",
      "function_follower_counts",
      current,
      forceRefresh,
    ).catch(() => []),
    followerBreakdown(
      query,
      "seniority_follower_type",
      "seniority_follower_counts",
      current,
      forceRefresh,
    ).catch(() => []),
    followerBreakdown(
      query,
      "staff_follower_range",
      "staff_follower_counts",
      current,
      forceRefresh,
    ).catch(() => []),
    followerBreakdown(
      query,
      "country_follower_name",
      "country_follower_counts",
      current,
      forceRefresh,
    ).catch(() => []),
  ]);

  const daySplit = splitRows(dailyRows, w);
  const days: LinkedInDay[] = dailyRows.map((r) => ({
    date: String(r.date),
    impressions: num(r.account_analytics_impression_count),
    clicks: num(r.account_analytics_click_count),
    newFollowers: num(r.followers_gain_organic) + num(r.followers_gain_paid),
  }));

  const impressions = compareField(daySplit, "account_analytics_impression_count");
  const clicks = compareField(daySplit, "account_analytics_click_count");
  const reactions = compareField(
    daySplit,
    "account_analytics_like_count",
    "account_analytics_comment_count",
    "account_analytics_share_count",
  );
  const engagementsWithClicks = compareField(
    daySplit,
    "account_analytics_click_count",
    "account_analytics_like_count",
    "account_analytics_comment_count",
    "account_analytics_share_count",
  );
  const totals: LinkedInReport["totals"] = {
    impressions,
    uniqueImpressions: compareField(daySplit, "account_analytics_unique_impressions_count"),
    clicks,
    ctr: compareRatio(clicks, impressions),
    likes: compareField(daySplit, "account_analytics_like_count"),
    comments: compareField(daySplit, "account_analytics_comment_count"),
    shares: compareField(daySplit, "account_analytics_share_count"),
    engagementRate: compareRatio(engagementsWithClicks, impressions),
    newFollowers: compareField(daySplit, "followers_gain_organic", "followers_gain_paid"),
    pageViews: compareField(daySplit, "all_page_views"),
  };

  const posts = toPosts(currentPostRows).sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  const newCurrent = posts.filter((p) => inWindow(p.date, w.currentFrom, w.currentTo));
  const newPrevious = toPosts(previousPostRows).filter((p) =>
    inWindow(p.date, w.previousFrom, w.previousTo),
  );
  const top = topBy(posts, (p) => p.impressions);

  return {
    platform: "linkedin",
    status: "ok",
    sample: false,
    accountName: dailyRaw.map((r) => str(r.organization_name)).find(Boolean) ?? null,
    summary: buildSummary({
      followers: latest(dailyRaw, "organization_follower_count"),
      newFollowers: totals.newFollowers,
      views: impressions,
      viewsLabel: "Impressions",
      engagements: reactions,
      posts: { current: newCurrent.length, previous: newPrevious.length },
      contentViews: {
        current: newCurrent.reduce((s, p) => s + p.impressions, 0),
        previous: newPrevious.reduce((s, p) => s + p.impressions, 0),
      },
      linkClicks: clicks,
      watchHours: {
        current: posts.reduce((s, p) => s + (p.videoWatchSec ?? 0), 0) / 3600,
        previous: toPosts(previousPostRows).reduce((s, p) => s + (p.videoWatchSec ?? 0), 0) / 3600,
      },
      topContent: top
        ? {
            title: top.text ?? "Untitled post",
            url: top.url,
            thumbnailUrl: top.thumbnailUrl,
            views: top.impressions,
          }
        : null,
    }),
    daily: dailySeries(days, (d) => d.impressions, w),
    totals,
    days: days.filter((d) => inWindow(d.date, w.currentFrom, w.currentTo)),
    posts,
    followerDemographics: { industry, function: fn, seniority, companySize, country },
    fetchedAt: new Date().toISOString(),
  };
}

export function notConnected(): LinkedInReport {
  const none = { current: null, previous: null };
  return {
    platform: "linkedin",
    status: "not_connected",
    sample: false,
    accountName: null,
    summary: emptySummary("Impressions"),
    daily: [],
    totals: {
      impressions: none,
      uniqueImpressions: none,
      clicks: none,
      ctr: none,
      likes: none,
      comments: none,
      shares: none,
      engagementRate: none,
      newFollowers: none,
      pageViews: none,
    },
    days: [],
    posts: [],
    followerDemographics: {
      industry: [],
      function: [],
      seniority: [],
      companySize: [],
      country: [],
    },
    fetchedAt: new Date().toISOString(),
  };
}
