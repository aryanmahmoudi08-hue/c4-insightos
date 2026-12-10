import { WindsorRow } from "../windsorClient";
import { FakeTable } from "./fakeWindsor";
import { CAPTIONS, historyDays, int, pick, rng, thumb, trend } from "./util";

const COLOR = "#9b79ee";

export function tiktokTables(): FakeTable[] {
  const r = rng(23);
  const days = historyDays();
  const followersEnd = 21870;

  const videos: WindsorRow[] = [];
  const sources: WindsorRow[] = [];
  const viewerTypes: WindsorRow[] = [];
  days.forEach((date, i) => {
    if (r() > 0.55) return;
    const g = trend(i, days.length, 1.9);
    const hit = r() < 0.1 ? 4 + r() * 8 : 1;
    const views = int(4200 * g * hit * (0.4 + r()));
    const duration = int(14 + r() * 50);
    const fullWatch = Math.min(0.6, (hit > 1 ? 0.26 : 0.08 + r() * 0.12) * (30 / duration) ** 0.5);
    const avgWatch = Math.round(duration * (0.28 + r() * 0.25) * 10) / 10;
    const likes = int(views * (0.04 + r() * 0.04));
    const id = `tt_${date}_${videos.length}`;
    videos.push({
      date,
      video_id: id,
      video_caption: pick(r, CAPTIONS),
      video_share_url: "https://www.tiktok.com/",
      video_thumbnail_url: thumb("TT", COLOR),
      video_duration: duration,
      video_views_count: views,
      video_reach: int(views * (0.72 + r() * 0.15)),
      video_likes: likes,
      video_comments: int(likes * (0.02 + r() * 0.05)),
      video_shares: int(views * (0.002 + r() * 0.01)),
      video_favorites: int(views * (0.003 + r() * 0.01)),
      video_average_time_watched: avgWatch,
      video_full_watched_rate: Math.round(fullWatch * 1000) / 10,
      video_total_time_watched: int(avgWatch * views),
      video_new_followers: int(views * (0.0015 + r() * 0.003) * (hit > 1 ? 1.5 : 1)),
      video_profile_views: int(views * (0.01 + r() * 0.015)),
    });
    const fyp = hit > 1 ? 0.9 : 0.62 + r() * 0.2;
    const rest = 1 - fyp;
    const mix: [string, number][] = [
      ["For_You", fyp],
      ["Personal_Profile", rest * 0.35],
      ["Follow", rest * 0.3],
      ["Search", rest * 0.25],
      ["Sound", rest * 0.1],
    ];
    mix.forEach(([source, share]) =>
      sources.push({
        date,
        video_id: id,
        video_impression_sources_impression_source: source,
        video_impression_sources_percentage: share * 100,
      }),
    );
    const fresh = hit > 1 ? 0.88 : 0.7 + r() * 0.15;
    viewerTypes.push(
      {
        date,
        video_id: id,
        video_audience_types_type: "NEW_VIEWER",
        video_audience_types_percentage: fresh * 100,
      },
      {
        date,
        video_id: id,
        video_audience_types_type: "RETURN_VIEWER",
        video_audience_types_percentage: (1 - fresh) * 100,
      },
    );
  });

  let followers = int(followersEnd / 1.45);
  const account: WindsorRow[] = days.map((date, i) => {
    const g = trend(i, days.length, 1.9);
    const fresh = videos
      .filter((v) => v.date === date)
      .reduce((s, v) => s + Number(v.video_views_count), 0);
    const views = int(1800 * g * (0.7 + r() * 0.6) + fresh * 0.6);
    const net = int(30 * g * (0.5 + r()) + fresh * 0.0018);
    const lost = int(net * (0.15 + r() * 0.15));
    followers += net;
    return {
      date,
      display_name: "Ascend Capital",
      username: "ascendcapital",
      total_followers_count: i === days.length - 1 ? followersEnd : followers,
      video_views: views,
      profile_views: int(views * (0.012 + r() * 0.008)),
      likes: int(views * (0.05 + r() * 0.02)),
      comments: int(views * (0.002 + r() * 0.002)),
      shares: int(views * (0.003 + r() * 0.003)),
      engaged_audience: int(views * (0.03 + r() * 0.02)),
      daily_total_followers: net,
      daily_lost_followers: lost,
      bio_link_clicks: int(views * (0.0008 + r() * 0.0008)),
      lead_submissions: int(r() * 3),
    };
  });

  const snapshot = days[days.length - 1];
  const pctRows = (labelField: string, pctField: string, entries: [string, number][]) =>
    entries.map(([label, share]) => ({
      date: snapshot,
      [labelField]: label,
      [pctField]: share * 100,
    }));
  const activity = Array.from({ length: 24 }, (_, hour) => ({
    date: snapshot,
    audience_activity_hour: String(hour),
    audience_activity_count: int(
      followersEnd *
        0.02 *
        (0.25 + Math.exp(-((hour - 19) ** 2) / 10) + 0.5 * Math.exp(-((hour - 12) ** 2) / 6)),
    ),
  }));

  return [
    { fields: Object.keys(account[0]), rows: account },
    { fields: Object.keys(videos[0]), rows: videos },
    { fields: Object.keys(sources[0]), rows: sources },
    { fields: Object.keys(viewerTypes[0]), rows: viewerTypes },
    { fields: Object.keys(activity[0]), rows: activity },
    {
      fields: ["audience_ages_age", "audience_ages_percentage"],
      rows: pctRows("audience_ages_age", "audience_ages_percentage", [
        ["18-24", 0.38],
        ["25-34", 0.36],
        ["35-44", 0.16],
        ["45-54", 0.07],
        ["55+", 0.03],
      ]),
    },
    {
      fields: ["audience_genders_gender", "audience_genders_percentage"],
      rows: pctRows("audience_genders_gender", "audience_genders_percentage", [
        ["Male", 0.66],
        ["Female", 0.32],
        ["Other", 0.02],
      ]),
    },
    {
      fields: ["audience_countries_country", "audience_countries_percentage"],
      rows: pctRows("audience_countries_country", "audience_countries_percentage", [
        ["US", 0.52],
        ["GB", 0.09],
        ["CA", 0.07],
        ["AU", 0.05],
        ["PH", 0.04],
        ["NG", 0.03],
        ["DE", 0.02],
      ]),
    },
    {
      fields: ["audience_cities_city_name", "audience_cities_percentage"],
      rows: pctRows("audience_cities_city_name", "audience_cities_percentage", [
        ["New York", 0.06],
        ["Los Angeles", 0.05],
        ["Houston", 0.03],
        ["London", 0.03],
        ["Chicago", 0.03],
        ["Atlanta", 0.02],
        ["Toronto", 0.02],
      ]),
    },
  ];
}
