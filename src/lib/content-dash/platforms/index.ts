import type { PlatformId, PlatformReport } from "../types";
import type { Windows } from "../metrics";
import type { QueryFn } from "../windsorClient";
import { fetchInstagram } from "./instagram";
import { fetchTikTok } from "./tiktok";
import { fetchYouTube } from "./youtube";
import { fetchLinkedIn } from "./linkedin";
import { fetchMeta } from "./meta";

const FETCHERS: Record<
  PlatformId,
  (q: QueryFn, w: Windows, refresh: boolean) => Promise<PlatformReport>
> = {
  instagram: fetchInstagram,
  tiktok: fetchTikTok,
  youtube: fetchYouTube,
  linkedin: fetchLinkedIn,
  meta: fetchMeta,
};

/** One channel's report for the window, read through `query` (Windsor, or the demo stand-in). */
export async function getReport(
  platform: PlatformId,
  w: Windows,
  query: QueryFn,
  options: { sample: boolean; refresh: boolean },
): Promise<PlatformReport> {
  const report = await FETCHERS[platform](query, w, options.refresh);
  return { ...report, sample: options.sample };
}

import { notConnected as igEmpty } from "./instagram";
import { notConnected as ttEmpty } from "./tiktok";
import { notConnected as ytEmpty } from "./youtube";
import { notConnected as liEmpty } from "./linkedin";
import { notConnected as metaEmpty } from "./meta";

const EMPTY: Record<PlatformId, () => PlatformReport> = {
  instagram: igEmpty,
  tiktok: ttEmpty,
  youtube: ytEmpty,
  linkedin: liEmpty,
  meta: metaEmpty,
};

/** The "not connected" report for a channel (no Windsor key, or Windsor has no data for it). */
export const notConnectedReport = (platform: PlatformId): PlatformReport => EMPTY[platform]();
