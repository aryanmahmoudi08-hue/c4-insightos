import { MetaAd, MetaCampaign, MetaDay, MetaReport, Compare } from "../types";
import { addTo, compareRatio, inWindow, ratio, toBreakdown, Windows, querySpan } from "../metrics";
import { WindsorRow, num, numOrNull, str, QueryFn } from "../windsorClient";
import { compareField, dailySeries, emptySummary, splitRows, topBy } from "./shared";

/** Windsor's Facebook Ads connector (Meta Marketing API, Ads Insights). Paid only: organic posts are in the Instagram section. */
const CONNECTOR = "facebook";

const AD_FIELDS = [
  "date",
  "account_name",
  "campaign",
  "ad_id",
  "ad_name",
  "thumbnail_url",
  "spend",
  "impressions",
  "link_clicks",
  "actions_lead",
  "actions_landing_page_view",
  "actions_video_view",
  "video_thruplay_watched_actions_video_view",
];

const PLACEMENT_FIELDS = ["date", "publisher_platform", "spend"];

const PLACEMENT_LABEL: Record<string, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  messenger: "Messenger",
  audience_network: "Audience Network",
  threads: "Threads",
};

function toAds(rows: WindsorRow[]): MetaAd[] {
  const groups = new Map<string, WindsorRow[]>();
  for (const r of rows) {
    const id = str(r.ad_id) ?? str(r.ad_name);
    if (!id) continue;
    groups.set(id, [...(groups.get(id) ?? []), r]);
  }
  return Array.from(groups.entries()).map(([id, rs]) => {
    const base = rs[0];
    const total = (f: string) => rs.reduce((s, r) => s + num(r[f]), 0);
    const anyNum = (f: string) =>
      rs.some((r) => numOrNull(r[f]) !== null && num(r[f]) > 0) ? total(f) : null;
    const spend = total("spend");
    const impressions = total("impressions");
    const linkClicks = total("link_clicks");
    const leads = total("actions_lead");
    const videoPlays = anyNum("actions_video_view");
    const thruplays = anyNum("video_thruplay_watched_actions_video_view");
    return {
      id,
      name: str(base.ad_name) ?? "Untitled ad",
      campaign: str(base.campaign),
      thumbnailUrl: str(base.thumbnail_url),
      spend,
      impressions,
      linkClicks,
      leads,
      landingPageViews: total("actions_landing_page_view"),
      videoPlays,
      thruplays,
      ctr: ratio(linkClicks, impressions),
      cpc: ratio(spend, linkClicks),
      costPerLead: ratio(spend, leads),
      hookRate: ratio(videoPlays, impressions),
      holdRate: ratio(thruplays, videoPlays),
    };
  });
}

function toCampaigns(ads: MetaAd[]): MetaCampaign[] {
  const by = new Map<string, MetaAd[]>();
  for (const a of ads) {
    const k = a.campaign ?? "No campaign name";
    by.set(k, [...(by.get(k) ?? []), a]);
  }
  return Array.from(by.entries())
    .map(([name, list]) => {
      const spend = list.reduce((s, a) => s + a.spend, 0);
      const impressions = list.reduce((s, a) => s + a.impressions, 0);
      const linkClicks = list.reduce((s, a) => s + a.linkClicks, 0);
      const leads = list.reduce((s, a) => s + a.leads, 0);
      return {
        name,
        spend,
        impressions,
        linkClicks,
        leads,
        ads: list.length,
        costPerLead: ratio(spend, leads),
        ctr: ratio(linkClicks, impressions),
      };
    })
    .sort((a, b) => b.spend - a.spend);
}

/** Video-only rate over the ads that have video, so image ads don't drag it to zero. */
function videoRate(
  ads: MetaAd[],
  top: (a: MetaAd) => number | null,
  bottom: (a: MetaAd) => number | null,
): number | null {
  let t = 0;
  let b = 0;
  for (const a of ads) {
    const x = top(a);
    const y = bottom(a);
    if (x === null || y === null) continue;
    t += x;
    b += y;
  }
  return b > 0 ? t / b : null;
}

export async function fetchMeta(
  query: QueryFn,
  w: Windows,
  forceRefresh = false,
): Promise<MetaReport> {
  const span = querySpan(w);

  const [adRows, placementRows] = await Promise.all([
    query(CONNECTOR, AD_FIELDS, { ...span, forceRefresh }),
    query(CONNECTOR, PLACEMENT_FIELDS, {
      dateFrom: w.currentFrom,
      dateTo: w.currentTo,
      forceRefresh,
    }).catch(() => []),
  ]);
  if (adRows.length === 0) return notConnected();

  const split = splitRows(adRows, w);
  const adsNow = toAds(split.current).sort((a, b) => b.spend - a.spend);
  const adsBefore = toAds(split.previous);

  const byDay = new Map<string, MetaDay>();
  for (const r of adRows) {
    const date = str(r.date)?.slice(0, 10);
    if (!date) continue;
    const d = byDay.get(date) ?? { date, spend: 0, impressions: 0, linkClicks: 0, leads: 0 };
    d.spend += num(r.spend);
    d.impressions += num(r.impressions);
    d.linkClicks += num(r.link_clicks);
    d.leads += num(r.actions_lead);
    byDay.set(date, d);
  }
  const days = Array.from(byDay.values()).sort((a, b) => a.date.localeCompare(b.date));

  const spend = compareField(split, "spend");
  const impressions = compareField(split, "impressions");
  const linkClicks = compareField(split, "link_clicks");
  const leads = compareField(split, "actions_lead");
  const thousand: Compare = {
    current: impressions.current === null ? null : impressions.current / 1000,
    previous: impressions.previous === null ? null : impressions.previous / 1000,
  };
  const activeAds = {
    current: adsNow.filter((a) => a.spend > 0).length,
    previous: adsBefore.filter((a) => a.spend > 0).length,
  };

  const placements = new Map<string, number>();
  for (const r of placementRows) {
    const p = str(r.publisher_platform);
    addTo(placements, p ? (PLACEMENT_LABEL[p.toLowerCase()] ?? p) : null, num(r.spend));
  }

  const top = topBy(adsNow, (a) => a.leads * 1e6 + a.spend);

  return {
    platform: "meta",
    status: "ok",
    sample: false,
    accountName: adRows.map((r) => str(r.account_name)).find(Boolean) ?? null,
    summary: {
      ...emptySummary("Impressions"),
      views: impressions,
      linkClicks,
      posts: activeAds,
      viewsPerPost: compareRatio(impressions, activeAds),
      topContent: top
        ? { title: top.name, url: null, thumbnailUrl: top.thumbnailUrl, views: top.impressions }
        : null,
    },
    daily: dailySeries(days, (d) => d.impressions, w),
    totals: {
      spend,
      impressions,
      cpm: compareRatio(spend, thousand),
      linkClicks,
      ctr: compareRatio(linkClicks, impressions),
      cpc: compareRatio(spend, linkClicks),
      leads,
      costPerLead: compareRatio(spend, leads),
      landingPageViews: compareField(split, "actions_landing_page_view"),
      hookRate: {
        current: videoRate(
          adsNow,
          (a) => a.videoPlays,
          (a) => (a.videoPlays === null ? null : a.impressions),
        ),
        previous: videoRate(
          adsBefore,
          (a) => a.videoPlays,
          (a) => (a.videoPlays === null ? null : a.impressions),
        ),
      },
      holdRate: {
        current: videoRate(
          adsNow,
          (a) => a.thruplays,
          (a) => a.videoPlays,
        ),
        previous: videoRate(
          adsBefore,
          (a) => a.thruplays,
          (a) => a.videoPlays,
        ),
      },
      activeAds,
    },
    days: days.filter((d) => inWindow(d.date, w.currentFrom, w.currentTo)),
    ads: adsNow,
    campaigns: toCampaigns(adsNow),
    placements: toBreakdown(placements),
    fetchedAt: new Date().toISOString(),
  };
}

export function notConnected(): MetaReport {
  const none = { current: null, previous: null };
  return {
    platform: "meta",
    status: "not_connected",
    sample: false,
    accountName: null,
    summary: emptySummary("Impressions"),
    daily: [],
    totals: {
      spend: none,
      impressions: none,
      cpm: none,
      linkClicks: none,
      ctr: none,
      cpc: none,
      leads: none,
      costPerLead: none,
      landingPageViews: none,
      hookRate: none,
      holdRate: none,
      activeAds: none,
    },
    days: [],
    ads: [],
    campaigns: [],
    placements: [],
    fetchedAt: new Date().toISOString(),
  };
}
