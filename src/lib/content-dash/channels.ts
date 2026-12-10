import type { PlatformId } from "./types";

export const CHANNEL_IDS = ["instagram", "tiktok", "youtube", "linkedin", "meta"] as const;

export interface ChannelMeta {
  id: PlatformId;
  name: string;
  /** Organic content, or paid ads. */
  kind: "organic" | "paid";
  /**
   * Categorical series colour, fixed per channel. Checked with the dataviz palette validator
   * on the card surface: passes lightness, chroma, normal-vision and contrast; colour-blind
   * separation is in the 6–8 band, allowed because every channel also shows its logo.
   */
  color: string;
  /** The Windsor.ai connector to connect for this channel. */
  windsorConnector: string;
  followerNoun: string;
  /** The acquisition-source name Ascend OS gives this channel's leads (normalizeAcquisitionSource). */
  sourceName: string;
  note?: string;
}

export const CHANNELS: ChannelMeta[] = [
  {
    id: "instagram",
    name: "Instagram",
    kind: "organic",
    color: "#e356a2",
    windsorConnector: "Instagram",
    followerNoun: "followers",
    sourceName: "Instagram",
  },
  {
    id: "tiktok",
    name: "TikTok",
    kind: "organic",
    color: "#9b79ee",
    windsorConnector: "TikTok Organic",
    followerNoun: "followers",
    sourceName: "TikTok",
  },
  {
    id: "youtube",
    name: "YouTube",
    kind: "organic",
    color: "#d7352d",
    windsorConnector: "YouTube",
    followerNoun: "subscribers",
    sourceName: "YouTube",
  },
  {
    id: "linkedin",
    name: "LinkedIn",
    kind: "organic",
    color: "#1870c2",
    windsorConnector: "LinkedIn Organic",
    followerNoun: "followers",
    sourceName: "LinkedIn",
    note: "Company page. Windsor can't read personal-profile posts.",
  },
  {
    id: "meta",
    name: "Meta Ads",
    kind: "paid",
    color: "#cb9317",
    windsorConnector: "Facebook Ads",
    followerNoun: "",
    sourceName: "Meta Ads",
    note: "Paid ads on Facebook and Instagram. Organic Instagram posts are in the Instagram section.",
  },
];

export const CHANNEL_BY_ID = Object.fromEntries(CHANNELS.map((c) => [c.id, c])) as Record<
  PlatformId,
  ChannelMeta
>;

/** Look a channel up by the source name Ascend OS uses for its leads ("Instagram", "Meta Ads", …). */
export const channelBySource = (name: string | null) =>
  CHANNELS.find((c) => c.sourceName === name) ?? null;

export const isChannelId = (v: unknown): v is PlatformId =>
  typeof v === "string" && (CHANNEL_IDS as readonly string[]).includes(v);

/**
 * The channels a workspace shows, in the fixed order above.
 *
 * `enabled` is the workspace setting: null means nobody has picked yet, and
 * every channel shows (each with its own Connect prompt) until someone does;
 * a list means exactly those, and a channel left out is not drawn at all.
 */
export function shownChannels(enabled: readonly string[] | null | undefined): ChannelMeta[] {
  if (!enabled) return CHANNELS;
  const set = new Set(enabled.filter(isChannelId));
  return CHANNELS.filter((c) => set.has(c.id));
}
