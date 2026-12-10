import { WindsorRow } from "../windsorClient";
import { FakeTable } from "./fakeWindsor";
import { CAPTIONS, historyDays, int, pick, rng, thumb, trend } from "./util";

const COLOR = "#e356a2";

export function instagramTables(): FakeTable[] {
  const r = rng(11);
  const days = historyDays();
  const followersEnd = 48213;

  // Posts: roughly 5 a week, a mix of reels, carousels and single images.
  const posts: WindsorRow[] = [];
  days.forEach((date, i) => {
    if (r() > 0.7) return;
    const g = trend(i, days.length, 1.35);
    const kindRoll = r();
    const kind = kindRoll < 0.55 ? "REEL" : kindRoll < 0.8 ? "CAROUSEL_ALBUM" : "IMAGE";
    const isReel = kind === "REEL";
    const hit = r() < 0.12 ? 3 + r() * 4 : 1;
    const views = int((isReel ? 6500 : 2600) * g * hit * (0.5 + r()));
    const reach = int(views * (isReel ? 0.62 + r() * 0.15 : 0.7 + r() * 0.15));
    const likes = int(views * (0.03 + r() * 0.03));
    const avgWatchMs = isReel ? int((4200 + r() * 9000) * (hit > 1 ? 1.3 : 1)) : null;
    posts.push({
      date,
      media_id: `ig_${date}_${posts.length}`,
      media_caption: pick(r, CAPTIONS),
      media_permalink: "https://www.instagram.com/",
      media_thumbnail_url: thumb(isReel ? "REEL" : kind === "IMAGE" ? "IMG" : "CAR", COLOR),
      media_url: null,
      media_type: isReel ? "VIDEO" : kind,
      media_product_type: isReel ? "REELS" : "FEED",
      media_views: views,
      media_reach: reach,
      media_like_count: likes,
      media_comments_count: int(likes * (0.04 + r() * 0.06)),
      media_saved: int(
        views * (kind === "CAROUSEL_ALBUM" ? 0.02 + r() * 0.025 : 0.004 + r() * 0.01),
      ),
      media_shares: int(views * (0.003 + r() * 0.012)),
      media_reposts: int(views * r() * 0.002),
      media_follows: int(reach * (0.002 + r() * 0.006) * (hit > 1 ? 1.6 : 1)),
      media_profile_visits: isReel ? null : int(reach * (0.01 + r() * 0.02)),
      media_reel_avg_watch_time: avgWatchMs,
      media_reel_total_watch_time: avgWatchMs === null ? null : avgWatchMs * views,
      media_reel_skip_rate: isReel ? Math.round((hit > 1 ? 22 : 34 + r() * 22) * 10) / 10 : null,
    });
  });

  // Account, daily.
  let followers = int(followersEnd / 1.22);
  const account: WindsorRow[] = days.map((date, i) => {
    const g = trend(i, days.length, 1.4);
    const postViews = posts
      .filter((p) => p.date === date)
      .reduce((s, p) => s + Number(p.media_views), 0);
    const views = int(2400 * g * (0.8 + r() * 0.4) + postViews * 0.55);
    const reach = int(views * (0.48 + r() * 0.1));
    const newFollowers = int(28 * g * (0.6 + r() * 0.8) + postViews * 0.0012);
    followers += newFollowers - int(newFollowers * 0.25);
    const nonFollower = 0.52 + r() * 0.16;
    return {
      date,
      account_name: "ascendcapital",
      followers_count: i === days.length - 1 ? followersEnd : followers,
      views,
      reach,
      follower_count: newFollowers,
      total_interactions: int(views * (0.045 + r() * 0.02)),
      accounts_engaged: int(reach * (0.04 + r() * 0.02)),
      saves: int(views * (0.006 + r() * 0.004)),
      shares: int(views * (0.005 + r() * 0.004)),
      profile_views_1d: int(reach * (0.03 + r() * 0.02)),
      website_clicks_1d: int(reach * (0.002 + r() * 0.002)),
      profile_links_taps: int(reach * r() * 0.0006),
      reach_followers: int(reach * (1 - nonFollower)),
      reach_non_followers: int(reach * nonFollower),
    };
  });

  // Stories: two live right now, a few expired.
  const stories: WindsorRow[] = [3, 9, 30, 50].map((hoursAgo, i) => {
    const posted = new Date(Date.now() - hoursAgo * 3600 * 1000);
    const views = int(3800 + r() * 3000);
    return {
      date: posted.toISOString().slice(0, 10),
      story_id: `story_${i}`,
      story_timestamp: posted.toISOString(),
      story_thumbnail_url: thumb("STORY", COLOR),
      story_views: views,
      story_reach: int(views * 0.9),
      story_replies: int(views * (0.004 + r() * 0.008)),
      story_shares: int(views * r() * 0.004),
      story_taps_forward: int(views * (0.35 + r() * 0.2)),
      story_taps_back: int(views * (0.02 + r() * 0.03)),
      story_exits: int(views * (0.08 + r() * 0.08)),
    };
  });

  const snapshot = days[days.length - 1];
  const shareRows = (nameField: string, sizeField: string, entries: [string, number][]) =>
    entries.map(([name, size]) => ({
      date: snapshot,
      [nameField]: name,
      [sizeField]: int(size * followersEnd),
    }));

  return [
    { fields: Object.keys(account[0]), rows: account },
    { fields: Object.keys(posts[0]), rows: posts },
    { fields: Object.keys(stories[0]), rows: stories },
    {
      fields: ["audience_age_name", "audience_age_size"],
      rows: shareRows("audience_age_name", "audience_age_size", [
        ["13-17", 0.02],
        ["18-24", 0.24],
        ["25-34", 0.39],
        ["35-44", 0.21],
        ["45-54", 0.09],
        ["55-64", 0.04],
        ["65+", 0.01],
      ]),
    },
    {
      fields: ["audience_gender_name", "audience_gender_size"],
      rows: shareRows("audience_gender_name", "audience_gender_size", [
        ["M", 0.61],
        ["F", 0.37],
        ["U", 0.02],
      ]),
    },
    {
      fields: ["audience_country_name", "audience_country_size"],
      rows: shareRows("audience_country_name", "audience_country_size", [
        ["US", 0.46],
        ["GB", 0.11],
        ["CA", 0.08],
        ["AU", 0.06],
        ["AE", 0.04],
        ["DE", 0.03],
        ["IN", 0.03],
        ["NL", 0.02],
      ]),
    },
    {
      fields: ["city", "audience_city_size"],
      rows: shareRows("city", "audience_city_size", [
        ["New York", 0.07],
        ["Los Angeles", 0.05],
        ["London", 0.05],
        ["Toronto", 0.03],
        ["Dubai", 0.03],
        ["Miami", 0.03],
        ["Sydney", 0.02],
        ["Austin", 0.02],
      ]),
    },
  ];
}
