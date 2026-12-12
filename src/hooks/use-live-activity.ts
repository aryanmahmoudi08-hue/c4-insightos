import { useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, useCurrentOrg } from "@/hooks/use-auth";
import { useDisplayTimezone } from "@/hooks/use-display-timezone";
import { useResourcePermissions } from "@/hooks/use-resource-permission";
import {
  buildFeed,
  FEED_EVENT_TYPES,
  type ActivityContext,
  type ActivityItem,
  type FeedLeadRow,
} from "@/lib/live-activity";
import { activityContextFn, setActivityHandleFn } from "@/lib/live-activity.functions";
import { claimLeadFn, listClaimersFn, reassignLeadFn } from "@/lib/conversation.functions";
import { mockLiveActivity } from "@/lib/dev-mock-data";

/* ── Panel state: open, width, last seen. Shared by the shell (which makes
   room for it), the top-bar toggle and the panel; kept per browser. ── */

const KEY = "ascendos-live-activity";
export const PANEL_MIN = 300;
export const PANEL_MAX = 560;
type PanelState = { open: boolean; width: number; seenAt: string | null };
const DEFAULT: PanelState = { open: false, width: 360, seenAt: null };
const clampWidth = (w: number) => Math.min(PANEL_MAX, Math.max(PANEL_MIN, Math.round(w)));

function load(): PanelState {
  if (typeof window === "undefined") return DEFAULT;
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<PanelState> | null;
    return {
      open: !!s?.open,
      width: clampWidth(Number(s?.width) || DEFAULT.width),
      seenAt: typeof s?.seenAt === "string" ? s.seenAt : null,
    };
  } catch {
    return DEFAULT;
  }
}

let panel: PanelState = load();
const listeners = new Set<() => void>();
function update(next: Partial<PanelState>) {
  panel = {
    ...panel,
    ...next,
    width: clampWidth(next.width ?? panel.width),
  };
  try {
    localStorage.setItem(KEY, JSON.stringify(panel));
  } catch {
    /* private mode: state still works for this tab */
  }
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useLiveActivityPanel() {
  const s = useSyncExternalStore(
    subscribe,
    () => panel,
    () => DEFAULT,
  );
  const now = () => new Date().toISOString();
  return {
    ...s,
    // Opening or closing marks everything up to now as seen.
    setOpen: (open: boolean) => update({ open, seenAt: now() }),
    toggle: () => update({ open: !panel.open, seenAt: now() }),
    setWidth: (width: number) => update({ width }),
    markSeen: () => update({ seenAt: now() }),
  };
}

/** Wide enough to put the panel beside the page rather than over it. */
const WIDE = "(min-width: 1280px)";
export function useWideScreen() {
  return useSyncExternalStore(
    (l) => {
      const m = window.matchMedia(WIDE);
      m.addEventListener("change", l);
      return () => m.removeEventListener("change", l);
    },
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
}

/** The feed names every payer and lead in the workspace, so it has its own
 *  permission (Access Control → Live activity): owners, admins, growth ops
 *  and sales managers by default, not reps. */
export function useLiveActivityAllowed() {
  const { data: org } = useCurrentOrg();
  const { devBypass } = useAuth();
  const { getPerm, ready } = useResourcePermissions();
  const orgId = (org as { org_id?: string } | undefined)?.org_id;
  return (devBypass || !!orgId) && ready && getPerm("live_activity").can_view;
}

/* ── The feed: last 7 days of events and opt-ins, refreshed while you watch. ── */

const WINDOW_DAYS = 7;

export function useLiveActivity(enabled: boolean, open: boolean) {
  const { data: org } = useCurrentOrg();
  const { devBypass } = useAuth();
  const { timezone } = useDisplayTimezone();
  const orgId = (org as { org_id?: string } | undefined)?.org_id;
  return useQuery({
    queryKey: ["live-activity", orgId, devBypass, timezone],
    enabled: enabled && (devBypass || !!orgId),
    // Every 20s while the panel is open; once a minute for the unseen count.
    refetchInterval: open ? 20_000 : 60_000,
    queryFn: async () => {
      if (devBypass) {
        const m = mockLiveActivity();
        return buildFeed(m.events, m.leads, timezone);
      }
      const since = new Date(Date.now() - WINDOW_DAYS * 86_400_000).toISOString();
      const [events, leads] = await Promise.all([
        supabase
          .from("events")
          .select("id, event_type, subject_id, payload, occurred_at")
          .eq("org_id", orgId!)
          .in("event_type", FEED_EVENT_TYPES)
          .gte("occurred_at", since)
          .order("occurred_at", { ascending: false })
          .limit(80),
        supabase
          .from("leads")
          .select("id, full_name, created_at, source_platform, source_campaign")
          .eq("org_id", orgId!)
          .gte("created_at", since)
          .order("created_at", { ascending: false })
          .limit(80),
      ]);
      if (events.error) throw events.error;
      if (leads.error) throw leads.error;
      const leadRows: FeedLeadRow[] = [...(leads.data ?? [])];
      // Applicants whose lead is older than the window still get a name.
      const known = new Set(leadRows.map((l) => l.id));
      const missing = [
        ...new Set(
          (events.data ?? [])
            .filter((e) => e.event_type === "lead.application_submitted" && e.subject_id)
            .map((e) => e.subject_id as string)
            .filter((id) => !known.has(id)),
        ),
      ];
      if (missing.length) {
        const { data } = await supabase
          .from("leads")
          .select("id, full_name, created_at")
          .eq("org_id", orgId!)
          .in("id", missing);
        leadRows.push(...(data ?? []));
      }
      return buildFeed(events.data ?? [], leadRows, timezone);
    },
  });
}

/* ── Acting on items: who's on what, who holds each lead, and the actions. ── */

const MOCK_CONTEXT = (items: ActivityItem[]): ActivityContext => ({
  orgId: "dev",
  me: "dev-user",
  canClaim: false,
  canAssign: true,
  handles: items
    .filter((i) => i.kind === "call.cancelled")
    .map((i) => ({ itemKey: i.id, userId: "dev-sam", name: "Sam Ortiz", at: i.at })),
  leads: Object.fromEntries(
    items
      .filter((i) => i.leadId)
      .map((i, n) => [
        i.leadId!,
        n % 3 === 0
          ? { state: "holding" as const, userId: "dev-jp", name: "Jordan Pike", expiresAt: null }
          : { state: "open" as const, userId: null, name: null, expiresAt: null },
      ]),
  ),
});

export function useActivityContext(items: ActivityItem[] | undefined, enabled: boolean) {
  const { devBypass } = useAuth();
  const fetchContext = useServerFn(activityContextFn);
  const itemKeys = (items ?? []).map((i) => i.id);
  const leadIds = [...new Set((items ?? []).flatMap((i) => (i.leadId ? [i.leadId] : [])))];
  return useQuery({
    queryKey: ["live-activity-context", devBypass, itemKeys.join(","), leadIds.join(",")],
    enabled: enabled && !!items,
    refetchInterval: 20_000,
    queryFn: async () =>
      devBypass ? MOCK_CONTEXT(items ?? []) : fetchContext({ data: { itemKeys, leadIds } }),
  });
}

export function useActivityActions() {
  const qc = useQueryClient();
  const { devBypass } = useAuth();
  const setHandle = useServerFn(setActivityHandleFn);
  const claim = useServerFn(claimLeadFn);
  const reassign = useServerFn(reassignLeadFn);
  const refresh = () => qc.invalidateQueries({ queryKey: ["live-activity-context"] });
  const onError = (e: Error) => toast.error(e.message);

  const handle = useMutation({
    mutationFn: async (v: { itemKey: string; on: boolean }) =>
      devBypass ? { ok: true as const } : setHandle({ data: v }),
    onSuccess: (r, v) => {
      if (!r.ok) toast.message(`${r.heldBy} is already on it`);
      else toast.success(v.on ? "You're on it — the team can see that" : "Let go");
      refresh();
    },
    onError,
  });
  const claimLead = useMutation({
    mutationFn: async (v: { orgId: string; leadId: string }) =>
      devBypass ? null : claim({ data: v }),
    onSuccess: () => {
      toast.success("Claimed. Reach out within 5 minutes or it goes back to the pool.");
      refresh();
    },
    onError,
  });
  const assignLead = useMutation({
    mutationFn: async (v: { orgId: string; leadId: string; toUserId: string; name: string }) =>
      devBypass
        ? null
        : reassign({ data: { orgId: v.orgId, leadId: v.leadId, toUserId: v.toUserId } }),
    onSuccess: (_r, v) => {
      toast.success(`Handed to ${v.name}`);
      refresh();
    },
    onError,
  });
  return { handle, claimLead, assignLead };
}

/** Setters and dialers a manager can hand a lead to. */
export function useClaimers(orgId: string | undefined, enabled: boolean) {
  const { devBypass } = useAuth();
  const list = useServerFn(listClaimersFn);
  return useQuery({
    queryKey: ["activity-claimers", orgId, devBypass],
    enabled: enabled && (devBypass || !!orgId),
    staleTime: 5 * 60_000,
    queryFn: async () =>
      devBypass
        ? [
            { userId: "dev-jp", name: "Jordan Pike" },
            { userId: "dev-am", name: "Alex Moreau" },
          ]
        : list({ data: { orgId: orgId! } }),
  });
}
