import { WindsorRow } from "../windsorClient";
import { FakeTable } from "./fakeWindsor";
import { CAPTIONS, daysBetween, historyDays, int, pick, rng, thumb, trend } from "./util";

const COLOR = "#d7352d";

interface Video {
  id: string;
  published: string;
  title: string;
  format: "shorts" | "videoOnDemand";
  launch: number;
  avgPct: number;
  lengthSec: number;
}

export function youtubeTables(): FakeTable[] {
  const r = rng(37);
  const days = historyDays();
  const subsEnd = 9840;

  const videos: Video[] = [];
  days.forEach((date, i) => {
    const g = trend(i, days.length, 1.15);
    if (i % 7 === 2 && r() < 0.9) {
      videos.push({
        id: `yt_long_${i}`,
        published: date,
        title: pick(r, CAPTIONS),
        format: "videoOnDemand",
        launch: 420 * g * (0.6 + r() * 1.2) * (r() < 0.12 ? 4 : 1),
        avgPct: 0.28 + r() * 0.22,
        lengthSec: int(600 + r() * 1500),
      });
    }
    if (r() < 0.35) {
      videos.push({
        id: `yt_short_${i}`,
        published: date,
        title: pick(r, CAPTIONS),
        format: "shorts",
        launch: 900 * g * (0.4 + r() * 1.4) * (r() < 0.1 ? 6 : 1),
        avgPct: 0.62 + r() * 0.3,
        lengthSec: int(20 + r() * 40),
      });
    }
  });

  // One row per video per day after publishing; long-form keeps earning (search), Shorts fade fast.
  const videoDays: WindsorRow[] = [];
  for (const v of videos) {
    for (const date of days) {
      const age = daysBetween(v.published, date);
      if (age < 0) continue;
      const decay = v.format === "shorts" ? Math.exp(-age / 3) : 0.15 + 0.85 * Math.exp(-age / 9);
      const views = int(v.launch * decay * (0.7 + r() * 0.6));
      if (views === 0) continue;
      const avgSec = Math.round(v.lengthSec * v.avgPct * 10) / 10;
      const likes = int(views * (v.format === "shorts" ? 0.03 : 0.04) * (0.6 + r() * 0.8));
      videoDays.push({
        date,
        video: v.id,
        video_title: v.title,
        videourl: "https://www.youtube.com/",
        videoimage: thumb(v.format === "shorts" ? "SHORT" : "VIDEO", COLOR),
        published_at: v.published,
        creator_content_type: v.format,
        views,
        estimated_minutes_watched: Math.round(((views * avgSec) / 60) * 10) / 10,
        average_view_duration: avgSec,
        average_view_percentage: Math.round(v.avgPct * 1000) / 10,
        likes,
        comments: int(likes * (0.05 + r() * 0.08)),
        shares: int(views * r() * 0.004),
        subscribers_gained: int(views * (v.format === "shorts" ? 0.0015 : 0.004) * (0.5 + r())),
      });
    }
  }

  let subs = int(subsEnd / 1.12);
  const daily: WindsorRow[] = days.map((date, i) => {
    const rows = videoDays.filter((v) => v.date === date);
    const total = (f: string) => rows.reduce((s, row) => s + Number(row[f] ?? 0), 0);
    const views = total("views");
    const minutes = total("estimated_minutes_watched");
    const gained = total("subscribers_gained");
    const lost = int(gained * (0.12 + r() * 0.1));
    subs += gained - lost;
    return {
      date,
      channel_title: "Ascend Capital",
      subscriber_count: i === days.length - 1 ? subsEnd : subs,
      views,
      engaged_views: int(views * (0.82 + r() * 0.08)),
      estimated_minutes_watched: Math.round(minutes),
      average_view_duration: views > 0 ? Math.round(((minutes * 60) / views) * 10) / 10 : 0,
      average_view_percentage: 44 + r() * 8,
      likes: total("likes"),
      comments: total("comments"),
      shares: total("shares"),
      subscribers_gained: gained,
      subscribers_lost: lost,
    };
  });

  const formats = videoDays.map((v) => ({
    date: v.date,
    creator_content_type: v.creator_content_type,
    views: v.views,
    estimated_minutes_watched: v.estimated_minutes_watched,
  }));

  const trafficMix: [string, number][] = [
    ["SHORTS", 0.34],
    ["YT_SEARCH", 0.22],
    ["RELATED_VIDEO", 0.18],
    ["BROWSE", 0.12],
    ["SUBSCRIBER", 0.06],
    ["EXT_URL", 0.05],
    ["NO_LINK_OTHER", 0.03],
  ];
  const terms: [string, number][] = [
    ["how to sell high ticket coaching", 0.22],
    ["sales call script", 0.17],
    ["how to get coaching clients", 0.15],
    ["setter vs closer", 0.11],
    ["high ticket closing", 0.1],
    ["coaching business model", 0.08],
    ["dm setting script", 0.07],
    ["webinar funnel", 0.05],
  ];
  const traffic: WindsorRow[] = [];
  const search: WindsorRow[] = [];
  for (const d of daily) {
    const views = Number(d.views);
    for (const [source, share] of trafficMix)
      traffic.push({
        date: d.date,
        traffic_source: source,
        views: int(views * share * (0.85 + r() * 0.3)),
      });
    for (const [term, share] of terms)
      search.push({
        date: d.date,
        traffic_source: "YT_SEARCH",
        traffic_source_detail: term,
        views: int(views * 0.22 * share * (0.7 + r() * 0.6)),
      });
  }

  const snapshot = days[days.length - 1];
  const split = (field: string, valueField: string, entries: [string, number][]) =>
    entries.map(([label, share]) => ({
      date: snapshot,
      [field]: label,
      [valueField]: share * 100,
    }));
  const viewsSplit = (field: string, entries: [string, number][]) =>
    entries.map(([label, share]) => ({
      date: snapshot,
      [field]: label,
      views: int(share * 100000),
    }));

  return [
    { fields: ["creator_content_type", "views", "estimated_minutes_watched"], rows: formats },
    { fields: ["traffic_source", "views"], rows: traffic },
    { fields: ["traffic_source", "traffic_source_detail", "views"], rows: search },
    { fields: Object.keys(daily[0]), rows: daily },
    { fields: Object.keys(videoDays[0]), rows: videoDays },
    {
      fields: ["viewer_age_group", "viewer_percentage"],
      rows: split("viewer_age_group", "viewer_percentage", [
        ["age13-17", 0.03],
        ["age18-24", 0.21],
        ["age25-34", 0.38],
        ["age35-44", 0.22],
        ["age45-54", 0.1],
        ["age55-64", 0.04],
        ["age65-", 0.02],
      ]),
    },
    {
      fields: ["viewer_gender", "viewer_percentage"],
      rows: split("viewer_gender", "viewer_percentage", [
        ["male", 0.78],
        ["female", 0.21],
        ["user_specified", 0.01],
      ]),
    },
    {
      fields: ["country", "views"],
      rows: viewsSplit("country", [
        ["US", 0.41],
        ["IN", 0.12],
        ["GB", 0.09],
        ["CA", 0.07],
        ["AU", 0.05],
        ["NG", 0.04],
        ["DE", 0.03],
        ["PH", 0.03],
      ]),
    },
    {
      fields: ["device_type", "views"],
      rows: viewsSplit("device_type", [
        ["MOBILE", 0.71],
        ["DESKTOP", 0.19],
        ["TV", 0.07],
        ["TABLET", 0.03],
      ]),
    },
  ];
}
