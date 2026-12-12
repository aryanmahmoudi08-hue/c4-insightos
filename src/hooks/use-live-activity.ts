import { useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, useCurrentOrg } from "@/hooks/use-auth";
import { useDisplayTimezone } from "@/hooks/use-display-timezone";
import { useResourcePermissions } from "@/hooks/use-resource-permission";
import { buildFeed, FEED_EVENT_TYPES, type FeedLeadRow } from "@/lib/live-activity";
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
