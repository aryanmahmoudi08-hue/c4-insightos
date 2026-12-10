import { WindsorRow } from "../windsorClient";
import { FakeTable } from "./fakeWindsor";
import { daysBetween, historyDays, int, pick, rng, thumb } from "./util";

const COLOR = "#cb9317";

const CAMPAIGNS = [
  "Webinar registrations",
  "Application funnel",
  "Retargeting: warm viewers",
  "Lead magnet: DM script",
];
const HOOKS = [
  "Founder story: from $0 to booked out",
  "Client result: 12 calls in 14 days",
  "3 signs you need a setter",
  "The offer mistake costing you sales",
  "Free training: closing high-ticket",
  "Behind the scenes: launch week",
  "Objection handling in 60 seconds",
  "Carousel: our content calendar",
  "Testimonial stack",
  "Static: apply for a strategy call",
];

/** Sample Meta Ads rows shaped like Windsor's Facebook Ads connector. */
export function metaTables(): FakeTable[] {
  const r = rng(77);
  const days = historyDays();

  const ads: {
    id: string;
    name: string;
    campaign: string;
    start: string;
    life: number;
    budget: number;
    video: boolean;
    ctr: number;
    cvr: number;
    hook: number;
  }[] = [];
  days.forEach((date, i) => {
    if (i % 6 !== 0 && r() > 0.12) return;
    const video = r() < 0.7;
    ads.push({
      id: `2385${String(100000 + i)}`,
      name: pick(r, HOOKS),
      campaign: pick(r, CAMPAIGNS),
      start: date,
      life: 14 + Math.floor(r() * 30),
      budget: 25 + r() * 60,
      video,
      ctr: 0.007 + r() * 0.012,
      cvr: 0.06 + r() * 0.12,
      hook: 0.18 + r() * 0.2,
    });
  });

  const adDays: WindsorRow[] = [];
  const placementDays: WindsorRow[] = [];
  for (const date of days) {
    let daySpend = 0;
    for (const a of ads) {
      const age = daysBetween(a.start, date);
      if (age < 0 || age > a.life) continue;
      const fatigue = Math.max(0.45, 1 - age / (a.life * 1.6));
      const spend = Math.round(a.budget * (0.8 + r() * 0.4) * 100) / 100;
      const cpm = 14 + r() * 10;
      const impressions = int((spend / cpm) * 1000);
      const linkClicks = int(impressions * a.ctr * fatigue);
      const plays = a.video ? int(impressions * a.hook * fatigue) : null;
      daySpend += spend;
      adDays.push({
        date,
        account_name: "Ascend Capital Ads",
        campaign: a.campaign,
        ad_id: a.id,
        ad_name: a.name,
        thumbnail_url: thumb(a.video ? "VIDEO" : "IMAGE", COLOR),
        spend,
        impressions,
        link_clicks: linkClicks,
        actions_lead: int(linkClicks * a.cvr * (0.6 + r() * 0.8)),
        actions_landing_page_view: int(linkClicks * (0.7 + r() * 0.15)),
        actions_video_view: plays,
        video_thruplay_watched_actions_video_view:
          plays === null ? null : int(plays * (0.22 + r() * 0.15)),
      });
    }
    const mix: [string, number][] = [
      ["instagram", 0.58],
      ["facebook", 0.34],
      ["messenger", 0.03],
      ["audience_network", 0.05],
    ];
    for (const [p, share] of mix) {
      placementDays.push({
        date,
        publisher_platform: p,
        spend: Math.round(daySpend * share * (0.85 + r() * 0.3) * 100) / 100,
      });
    }
  }

  return [
    { fields: Object.keys(adDays[0]), rows: adDays },
    { fields: Object.keys(placementDays[0]), rows: placementDays },
  ];
}
