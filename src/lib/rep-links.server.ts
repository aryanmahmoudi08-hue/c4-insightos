/**
 * Making a rep link. Done on the server so the tag on the link is always
 * the caller's own — a rep can't make a link that credits someone else.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { memberRoles } from "./comms/dialer.server";
import { createTrackedLink } from "./tracked-links.server";
import { parseStoredSettings } from "./workspace-settings.functions";
import { buildRepUrl, channelByKey, repTag } from "./rep-links";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tracked_links is ahead of the generated types
const db = supabaseAdmin as any;

export async function createRepLink(
  orgId: string,
  userId: string,
  input: { pageId: string; channel: string; content?: string | null },
) {
  const roles = await memberRoles(orgId, userId);
  if (!roles?.length) throw new Error("You are not a member of this workspace.");
  if (roles.every((r) => r === "viewer")) throw new Error("Viewers can't make links.");

  const channel = channelByKey(input.channel);
  if (!channel) throw new Error("Pick where you're sending the link.");

  const { data: org } = await db.from("organizations").select("settings").eq("id", orgId).single();
  const settings = parseStoredSettings((org?.settings ?? {}) as Record<string, unknown>);
  const page = settings.links.pages.find((p) => p.id === input.pageId);
  if (!page) throw new Error("That page isn't in the company's list any more.");

  const { data: profile } = await db
    .from("profiles")
    .select("display_name")
    .eq("id", userId)
    .maybeSingle();
  const tag = repTag(profile?.display_name ?? null, userId);
  const destination = buildRepUrl(page.url, {
    pageName: page.name,
    channel,
    tag,
    content: input.content,
  });
  const content = input.content?.trim();
  const link = await createTrackedLink(db, {
    orgId,
    userId,
    destinationUrl: destination,
    label: [page.name, channel.label, content].filter(Boolean).join(" · "),
    kind: "rep_link",
  });
  return { ...link, tag };
}
