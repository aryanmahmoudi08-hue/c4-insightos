export type PlatformId = "instagram" | "tiktok" | "youtube" | "linkedin" | "meta";

/** A number for the selected period and the same-length period before it. null = the platform doesn't report it. */
export interface Compare {
  current: number | null;
  previous: number | null;
}

export interface Breakdown {
  label: string;
  /** 0..1 share of the total. */
  share: number;
}

export interface TopContent {
  title: string;
  url: string | null;
  thumbnailUrl: string | null;
  views: number;
}

/** The same handful of numbers for every channel, so the overview can line them up. */
export interface ChannelSummary {
  followers: number | null;
  newFollowers: Compare;
  views: Compare;
  /** What "views" means on this platform (LinkedIn only reports impressions). */
  viewsLabel: string;
  engagements: Compare;
  engagementRate: Compare;
  posts: Compare;
  viewsPerPost: Compare;
  linkClicks: Compare;
  watchHours: Compare;
  topContent: TopContent | null;
}

export interface DailyViews {
  date: string;
  views: number;
}

interface ReportBase {
  platform: PlatformId;
  status: "ok" | "not_connected";
  sample: boolean;
  accountName: string | null;
  summary: ChannelSummary;
  daily: DailyViews[];
  fetchedAt: string;
}

// ---------- Instagram ----------

export interface InstagramPost {
  id: string;
  date: string | null;
  caption: string | null;
  url: string | null;
  thumbnailUrl: string | null;
  /** REEL, IMAGE, CAROUSEL or VIDEO */
  type: string;
  views: number;
  reach: number;
  likes: number;
  comments: number;
  saves: number;
  shares: number;
  reposts: number;
  follows: number | null;
  profileVisits: number | null;
  avgWatchSec: number | null;
  totalWatchSec: number | null;
  /** 0..1, reels only: share of views that left in the first 3 seconds. */
  skipRate: number | null;
  engagementRate: number;
}

export interface InstagramStory {
  id: string;
  postedAt: string | null;
  thumbnailUrl: string | null;
  views: number;
  reach: number;
  replies: number;
  shares: number;
  tapsForward: number;
  tapsBack: number;
  exits: number;
}

export interface InstagramDay {
  date: string;
  views: number;
  reach: number;
  newFollowers: number;
  interactions: number;
}

export interface InstagramReport extends ReportBase {
  platform: "instagram";
  totals: {
    views: Compare;
    reach: Compare;
    nonFollowerReachShare: Compare;
    accountsEngaged: Compare;
    interactions: Compare;
    saves: Compare;
    shares: Compare;
    profileViews: Compare;
    websiteClicks: Compare;
    newFollowers: Compare;
  };
  reels: {
    count: number;
    avgWatchSec: number | null;
    avgSkipRate: number | null;
    viewsShare: number | null;
  };
  days: InstagramDay[];
  posts: InstagramPost[];
  activeStories: InstagramStory[];
  audience: { age: Breakdown[]; gender: Breakdown[]; country: Breakdown[]; city: Breakdown[] };
}

// ---------- TikTok ----------

export interface TikTokVideo {
  id: string;
  date: string | null;
  caption: string | null;
  url: string | null;
  thumbnailUrl: string | null;
  durationSec: number | null;
  views: number;
  reach: number;
  likes: number;
  comments: number;
  shares: number;
  saves: number;
  avgWatchSec: number | null;
  /** 0..1 share of viewers who watched to the end. */
  fullWatchRate: number | null;
  totalWatchSec: number | null;
  newFollowers: number;
  profileViews: number;
  engagementRate: number;
}

export interface TikTokDay {
  date: string;
  views: number;
  profileViews: number;
  newFollowers: number;
}

export interface TikTokReport extends ReportBase {
  platform: "tiktok";
  totals: {
    views: Compare;
    profileViews: Compare;
    likes: Compare;
    comments: Compare;
    shares: Compare;
    engagedAudience: Compare;
    newFollowers: Compare;
    lostFollowers: Compare;
    bioLinkClicks: Compare;
    leadSubmissions: Compare;
  };
  days: TikTokDay[];
  videos: TikTokVideo[];
  trafficSources: Breakdown[];
  viewerTypes: Breakdown[];
  /** Followers online by hour of day (0-23), relative to the busiest hour (0..1). */
  activeHours: { hour: number; level: number }[];
  audience: { age: Breakdown[]; gender: Breakdown[]; country: Breakdown[]; city: Breakdown[] };
}

// ---------- YouTube ----------

export interface YouTubeVideo {
  id: string;
  date: string | null;
  title: string | null;
  url: string | null;
  thumbnailUrl: string | null;
  views: number;
  watchMinutes: number;
  avgViewSec: number | null;
  /** 0..1 */
  avgViewPct: number | null;
  likes: number;
  comments: number;
  shares: number;
  subscribersGained: number;
  engagementRate: number;
}

export interface YouTubeDay {
  date: string;
  views: number;
  watchMinutes: number;
  netSubscribers: number;
}

export interface YouTubeReport extends ReportBase {
  platform: "youtube";
  totals: {
    views: Compare;
    engagedViews: Compare;
    watchHours: Compare;
    avgViewSec: Compare;
    avgViewPct: Compare;
    likes: Compare;
    comments: Compare;
    shares: Compare;
    subscribersGained: Compare;
    subscribersLost: Compare;
  };
  days: YouTubeDay[];
  videos: YouTubeVideo[];
  formats: { label: string; views: number; watchMinutes: number }[];
  trafficSources: Breakdown[];
  searchTerms: { term: string; views: number }[];
  audience: { age: Breakdown[]; gender: Breakdown[]; country: Breakdown[]; device: Breakdown[] };
}

// ---------- LinkedIn (company page) ----------

export interface LinkedInPost {
  id: string;
  date: string | null;
  text: string | null;
  url: string | null;
  thumbnailUrl: string | null;
  type: string;
  impressions: number;
  uniqueImpressions: number;
  clicks: number;
  likes: number;
  comments: number;
  shares: number;
  ctr: number;
  engagementRate: number;
  videoViews: number | null;
  videoWatchSec: number | null;
}

export interface LinkedInDay {
  date: string;
  impressions: number;
  clicks: number;
  newFollowers: number;
}

export interface LinkedInReport extends ReportBase {
  platform: "linkedin";
  totals: {
    impressions: Compare;
    uniqueImpressions: Compare;
    clicks: Compare;
    ctr: Compare;
    likes: Compare;
    comments: Compare;
    shares: Compare;
    engagementRate: Compare;
    newFollowers: Compare;
    pageViews: Compare;
  };
  days: LinkedInDay[];
  posts: LinkedInPost[];
  followerDemographics: {
    industry: Breakdown[];
    function: Breakdown[];
    seniority: Breakdown[];
    companySize: Breakdown[];
    country: Breakdown[];
  };
}

// ---------- Meta Ads (paid) ----------

export interface MetaAd {
  id: string;
  name: string;
  campaign: string | null;
  thumbnailUrl: string | null;
  spend: number;
  impressions: number;
  linkClicks: number;
  leads: number;
  landingPageViews: number;
  /** 3-second video plays (null for image ads). */
  videoPlays: number | null;
  thruplays: number | null;
  ctr: number | null;
  cpc: number | null;
  costPerLead: number | null;
  /** 3-second plays ÷ impressions. */
  hookRate: number | null;
  /** ThruPlays ÷ 3-second plays. */
  holdRate: number | null;
}

export interface MetaCampaign {
  name: string;
  spend: number;
  impressions: number;
  linkClicks: number;
  leads: number;
  ads: number;
  costPerLead: number | null;
  ctr: number | null;
}

export interface MetaDay {
  date: string;
  spend: number;
  impressions: number;
  linkClicks: number;
  leads: number;
}

export interface MetaReport extends ReportBase {
  platform: "meta";
  totals: {
    spend: Compare;
    impressions: Compare;
    cpm: Compare;
    linkClicks: Compare;
    ctr: Compare;
    cpc: Compare;
    leads: Compare;
    costPerLead: Compare;
    landingPageViews: Compare;
    hookRate: Compare;
    holdRate: Compare;
    activeAds: Compare;
  };
  days: MetaDay[];
  ads: MetaAd[];
  campaigns: MetaCampaign[];
  /** Spend by where the ad ran (Facebook, Instagram, Messenger, Audience Network). */
  placements: Breakdown[];
}

export type PlatformReport =
  InstagramReport | TikTokReport | YouTubeReport | LinkedInReport | MetaReport;

export interface ApiError {
  error: string;
}

/* ------------------------------------------------------------------ */
/* Cash & leads, read from Ascend OS                                  */
/* ------------------------------------------------------------------ */

/** Ascend OS's own source-report numbers (source-leaderboard.ts). Money in USD cents. */
export interface CashMetrics {
  leads: number;
  /** Leads that came with a submitted application (not a partial). */
  applications: number;
  /** Calendly bookings. */
  booked: number;
  /** Calls marked showed (Ascend OS's command-center funnel). */
  showed: number;
  /** Calls with an offer made, or closed. */
  offers: number;
  closed: number;
  cashCents: number;
  /** Contract value on closed calls (cash when no contract value was logged). */
  revenueCents: number;
}

export interface CashRow {
  key: string;
  label: string;
  /** Channel this row belongs to, when it has one ("Instagram", "TikTok", …). */
  platform: string | null;
  current: CashMetrics;
  previous: CashMetrics;
}

export interface CashReport {
  status: "ok";
  sample: boolean;
  totals: CashRow;
  /** One row per acquisition source (utm_source), unattributed excluded. */
  byPlatform: CashRow[];
  unattributed: CashRow;
  /** Channel × content format, from the post a lead's utm_content points at. */
  byFormat: CashRow[];
  /** Channel × placement (utm_medium as delivered: bio, story, dm, …). */
  byPlacement: CashRow[];
  /** Individual posts (a logged content piece, or a raw utm_content tag). */
  byContent: CashRow[];
  /** Calls with non-USD cash that had no exchange rate for their day, left out of the sums. */
  nonUsdExcluded: number;
  fetchedAt: string;
}
