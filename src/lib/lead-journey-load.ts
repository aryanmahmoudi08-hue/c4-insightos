/**
 * Reads everything the Lead Journey is built from, for one lead. Takes the
 * client to read with: the browser's (RLS-scoped) on the Lead Journey tab, the
 * service-role one in the Inbox's server functions.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { JourneyInput } from "./lead-journey";
import { memberForTag } from "./rep-links";

export type JourneyLeadLike = JourneyInput["lead"] & { id: string };

export async function loadJourney(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- several of these tables are ahead of the generated types
  sb: SupabaseClient<any, any, any>,
  orgId: string,
  lead: JourneyLeadLike,
): Promise<JourneyInput> {
  const tag = (lead.application_data?.hidden as Record<string, string> | undefined)?.utm_term;
  const [events, touches, calls, targets, links, clients, members] = await Promise.all([
    sb
      .from("lead_events")
      .select("event_type, occurred_at, payload")
      .eq("org_id", orgId)
      .eq("lead_id", lead.id)
      .order("occurred_at")
      .limit(200),
    sb
      .from("lead_content_touches")
      .select("touch_type, touched_at, content_pieces(title, platform)")
      .eq("org_id", orgId)
      .eq("lead_id", lead.id)
      .limit(100),
    sb
      .from("calls")
      .select(
        "id, created_at, scheduled_for, status, showed, closed, cancelled, closer_name, cash_collected_cents, contract_value_cents, original_currency",
      )
      .eq("org_id", orgId)
      .eq("lead_id", lead.id)
      .limit(50),
    sb
      .from("crm_activity_targets")
      .select("activity_id")
      .eq("org_id", orgId)
      .eq("entity_type", "legacy_lead")
      .eq("entity_id", lead.id)
      .limit(200),
    sb.from("tracked_links").select("id, label").eq("org_id", orgId).eq("lead_id", lead.id),
    sb
      .from("clients")
      .select(
        "id, contract_value_cents, invested_to_date_cents, installments_remaining, installment_amount_cents, expected_next_payment_date, payment_plan, offer_name, start_date",
      )
      .eq("org_id", orgId)
      .eq("lead_id", lead.id)
      .limit(1),
    tag ? sb.from("memberships").select("user_id").eq("org_id", orgId) : { data: [] },
  ]);

  const activityIds = ((targets.data ?? []) as { activity_id: string }[]).map((t) => t.activity_id);
  const linkRows = (links.data ?? []) as { id: string; label: string | null }[];
  const client = (
    (clients.data ?? []) as (NonNullable<JourneyInput["client"]> & { id: string })[]
  )[0];
  const callIds = ((calls.data ?? []) as { id: string }[]).map((c) => c.id);

  const payFilter = [
    client ? `client_id.eq.${client.id}` : null,
    callIds.length ? `call_id.in.(${callIds.join(",")})` : null,
  ]
    .filter(Boolean)
    .join(",");
  const rep = tag ? memberForTag(tag, (members.data ?? []) as { user_id: string }[]) : null;

  const [activities, clicks, payments, profile] = await Promise.all([
    activityIds.length
      ? sb.from("crm_activities").select("occurred_at, title, activity_type").in("id", activityIds)
      : { data: [] },
    linkRows.length
      ? sb
          .from("tracked_link_clicks")
          .select("link_id, clicked_at")
          .in(
            "link_id",
            linkRows.map((l) => l.id),
          )
          .limit(200)
      : { data: [] },
    payFilter
      ? sb
          .from("payments")
          .select("collected_at, created_at, amount_cents, status, processor, payment_type")
          .eq("org_id", orgId)
          .or(payFilter)
          .limit(200)
      : { data: [] },
    rep
      ? sb.from("profiles").select("display_name").eq("id", rep.user_id).maybeSingle()
      : { data: null },
  ]);

  return {
    lead,
    repName: rep ? (profile.data?.display_name ?? "a rep") : null,
    events: events.data ?? [],
    touches: (
      (touches.data ?? []) as Array<{
        touch_type: string | null;
        touched_at: string;
        content_pieces:
          | { title: string | null; platform: string | null }
          | { title: string | null; platform: string | null }[]
          | null;
      }>
    ).map((t) => {
      const cp = Array.isArray(t.content_pieces) ? t.content_pieces[0] : t.content_pieces;
      return {
        touched_at: t.touched_at,
        touch_type: t.touch_type,
        title: cp?.title ?? null,
        platform: cp?.platform ?? null,
      };
    }),
    calls: calls.data ?? [],
    activities: activities.data ?? [],
    linkClicks: ((clicks.data ?? []) as { link_id: string; clicked_at: string }[]).map((c) => ({
      clicked_at: c.clicked_at,
      label: linkRows.find((l) => l.id === c.link_id)?.label ?? null,
    })),
    client: client ?? null,
    payments: payments.data ?? [],
  };
}
