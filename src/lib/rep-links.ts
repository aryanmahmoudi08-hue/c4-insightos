/**
 * Rep links: a setter or dialer picks one of the company's pages and a
 * channel, and gets a link tagged to them. The tag rides in `utm_term`, the
 * one UTM slot nothing else in the funnel uses, so a lead that comes back
 * through it can be credited to the rep who sent it.
 *
 * The tag is "<first-name>-<first 6 of their user id>": readable in a URL,
 * stable if the name changes (credit resolves by the id part), and unique
 * within a workspace in practice.
 */

export type RepChannel = { key: string; label: string; source: string; medium: string };

/** Where the link is sent. `source`/`medium` follow how the rest of the app
 *  reads UTMs (normalizeAcquisitionSource reads utm_source as the platform). */
export const REP_CHANNELS: RepChannel[] = [
  { key: "ig_dm", label: "Instagram DM", source: "instagram", medium: "dm" },
  { key: "tiktok_dm", label: "TikTok DM", source: "tiktok", medium: "dm" },
  { key: "x_dm", label: "X DM", source: "x", medium: "dm" },
  { key: "fb_dm", label: "Facebook DM", source: "facebook", medium: "dm" },
  { key: "linkedin_dm", label: "LinkedIn DM", source: "linkedin", medium: "dm" },
  { key: "sms", label: "Text message", source: "sms", medium: "sms" },
  { key: "call", label: "After a call", source: "phone", medium: "call" },
  { key: "email", label: "Email", source: "email", medium: "email" },
];

export const channelByKey = (key: string) => REP_CHANNELS.find((c) => c.key === key) ?? null;

export function slugify(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export function repTag(name: string | null | undefined, userId: string): string {
  const first = slugify((name ?? "").trim().split(/\s+/)[0] ?? "") || "rep";
  return `${first}-${userId.replace(/-/g, "").slice(0, 6).toLowerCase()}`;
}

/** The user-id prefix inside a tag, or null if it isn't one of ours. */
export function tagIdPrefix(tag: string | null | undefined): string | null {
  const m = /-([0-9a-f]{6})$/.exec((tag ?? "").trim().toLowerCase());
  return m ? m[1] : null;
}

/** Which member a tag belongs to, matched on the id prefix. */
export function memberForTag<T extends { user_id: string }>(
  tag: string | null | undefined,
  members: readonly T[],
): T | null {
  const p = tagIdPrefix(tag);
  if (!p) return null;
  return members.find((m) => m.user_id.replace(/-/g, "").toLowerCase().startsWith(p)) ?? null;
}

/**
 * The page URL with this rep's UTMs. Any query the page already has is
 * kept; only the utm_* keys this sets are replaced.
 */
export function buildRepUrl(
  pageUrl: string,
  opts: { pageName: string; channel: RepChannel; tag: string; content?: string | null },
): string {
  const url = new URL(pageUrl.trim());
  url.searchParams.set("utm_source", opts.channel.source);
  url.searchParams.set("utm_medium", opts.channel.medium);
  url.searchParams.set("utm_campaign", slugify(opts.pageName) || "page");
  url.searchParams.set("utm_term", opts.tag);
  const content = slugify(opts.content ?? "");
  if (content) url.searchParams.set("utm_content", content);
  else url.searchParams.delete("utm_content");
  return url.toString();
}

/** Read the UTMs back off a stored destination, for grouping and display. */
export function utmsOf(url: string): Record<string, string> {
  try {
    const u = new URL(url);
    const out: Record<string, string> = {};
    for (const [k, v] of u.searchParams) if (k.startsWith("utm_")) out[k] = v;
    return out;
  } catch {
    return {};
  }
}

export type CompanyPage = { id: string; name: string; url: string };

export function pageProblem(
  p: { name: string; url: string },
  others: CompanyPage[],
): string | null {
  if (!p.name.trim()) return "Give the page a name.";
  if (others.some((o) => o.name.trim().toLowerCase() === p.name.trim().toLowerCase()))
    return "There's already a page with that name.";
  try {
    const u = new URL(p.url.trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return "Use an http(s) link.";
  } catch {
    return "Paste the full link, including https://";
  }
  return null;
}
