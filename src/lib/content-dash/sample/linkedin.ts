import { WindsorRow } from "../windsorClient";
import { FakeTable } from "./fakeWindsor";
import { CAPTIONS, daysBetween, historyDays, int, pick, rng, thumb, trend } from "./util";

const COLOR = "#1870c2";

export function linkedinTables(): FakeTable[] {
  const r = rng(53);
  const days = historyDays();
  const followersEnd = 3140;

  const posts: {
    id: string;
    published: string;
    text: string;
    type: string;
    launch: number;
    ctr: number;
  }[] = [];
  days.forEach((date, i) => {
    if (r() > 0.32) return;
    const g = trend(i, days.length, 1.25);
    const type = pick(r, ["text", "image", "image", "document", "video", "article"]);
    posts.push({
      id: `urn:li:share:73000000000${String(100000 + i)}`,
      published: `${date}T14:00:00Z`,
      text: pick(r, CAPTIONS),
      type,
      launch: 900 * g * (0.5 + r()) * (type === "document" ? 1.6 : 1) * (r() < 0.1 ? 3 : 1),
      ctr: type === "document" ? 0.05 + r() * 0.04 : 0.008 + r() * 0.02,
    });
  });

  const postDays: WindsorRow[] = [];
  for (const p of posts) {
    for (const date of days) {
      const age = daysBetween(p.published.slice(0, 10), date);
      if (age < 0 || age > 21) continue;
      const impressions = int(p.launch * Math.exp(-age / 2.2) * (0.7 + r() * 0.6));
      if (impressions === 0) continue;
      const isVideo = p.type === "video";
      const videoViews = isVideo ? int(impressions * (0.18 + r() * 0.1)) : null;
      postDays.push({
        date,
        post_id: p.id,
        share_published_time: p.published,
        share_text: p.text,
        share_title: null,
        share_post_type: p.type,
        share_image_url: thumb(p.type.toUpperCase().slice(0, 5), COLOR),
        share_impression_count: impressions,
        share_unique_impressions_count: int(impressions * 0.68),
        share_clicks_count: int(impressions * p.ctr),
        share_like_count: int(impressions * (0.012 + r() * 0.012)),
        share_comment_count: int(impressions * r() * 0.003),
        share_count: int(impressions * r() * 0.0015),
        share_video_views: videoViews,
        share_video_watch_time: videoViews === null ? null : int(videoViews * (9000 + r() * 12000)),
      });
    }
  }

  let followers = int(followersEnd / 1.15);
  const daily: WindsorRow[] = days.map((date, i) => {
    const rows = postDays.filter((p) => p.date === date);
    const total = (f: string) => rows.reduce((s, row) => s + Number(row[f] ?? 0), 0);
    const organic = int(2 + r() * 4 + total("share_impression_count") * 0.002);
    const paid = r() < 0.1 ? int(r() * 4) : 0;
    followers += organic + paid;
    return {
      date,
      organization_name: "Ascend Capital",
      organization_follower_count: i === days.length - 1 ? followersEnd : followers,
      account_analytics_impression_count: total("share_impression_count"),
      account_analytics_unique_impressions_count: total("share_unique_impressions_count"),
      account_analytics_click_count: total("share_clicks_count"),
      account_analytics_like_count: total("share_like_count"),
      account_analytics_comment_count: total("share_comment_count"),
      account_analytics_share_count: total("share_count"),
      followers_gain_organic: organic,
      followers_gain_paid: paid,
      all_page_views: int(20 + r() * 30 + total("share_clicks_count") * 0.3),
    };
  });

  const demo = (labelField: string, countField: string, entries: [string, number][]) => ({
    fields: [labelField, countField],
    rows: entries.map(([label, share]) => ({
      date: days[days.length - 1],
      [labelField]: label,
      [countField]: int(share * followersEnd),
    })),
  });

  return [
    { fields: Object.keys(daily[0]), rows: daily },
    { fields: Object.keys(postDays[0]), rows: postDays },
    demo("industry_follower_type", "industry_follower_counts", [
      ["Professional Training & Coaching", 0.24],
      ["Financial Services", 0.14],
      ["Marketing Services", 0.12],
      ["Software Development", 0.09],
      ["Real Estate", 0.07],
      ["Business Consulting", 0.07],
      ["Retail", 0.04],
    ]),
    demo("function_follower_type", "function_follower_counts", [
      ["Business Development", 0.27],
      ["Entrepreneurship", 0.22],
      ["Sales", 0.19],
      ["Marketing", 0.12],
      ["Operations", 0.06],
      ["Consulting", 0.05],
    ]),
    demo("seniority_follower_type", "seniority_follower_counts", [
      ["Owner", 0.29],
      ["Senior", 0.21],
      ["Entry", 0.16],
      ["Manager", 0.13],
      ["Director", 0.09],
      ["CXO", 0.07],
      ["VP", 0.03],
    ]),
    demo("staff_follower_range", "staff_follower_counts", [
      ["1 employee", 0.31],
      ["2-10", 0.27],
      ["11-50", 0.16],
      ["51-200", 0.1],
      ["201-500", 0.06],
      ["501-1,000", 0.04],
      ["1,001+", 0.06],
    ]),
    demo("country_follower_name", "country_follower_counts", [
      ["United States", 0.48],
      ["United Kingdom", 0.1],
      ["Canada", 0.08],
      ["United Arab Emirates", 0.06],
      ["Australia", 0.05],
      ["India", 0.05],
      ["Germany", 0.03],
    ]),
  ];
}
