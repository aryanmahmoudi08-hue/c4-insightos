/**
 * The workspace's card layout, shared by every card on every page.
 *
 *   - which cards / sections / integrations are hidden (saved on the
 *     workspace, so it applies to the whole team)
 *   - "Customize" mode: admins see every card, hidden ones faded, with
 *     controls to hide or show them in place
 *   - which integrations are connected, so a "Not tracked" card can offer
 *     Connect, or say it's connected and waiting for data
 */
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, useCurrentOrg } from "@/hooks/use-auth";
import { useRole } from "@/hooks/use-role";
import {
  getWorkspaceSettingsFn,
  updateWorkspaceSettingsFn,
} from "@/lib/workspace-settings.functions";
import {
  EMPTY_LAYOUT,
  parseLayout,
  removeChart,
  resetPageOrder,
  saveChart,
  setSectionOrder,
  toggleBand,
  toggleCard,
  toggleIntegration,
  type CardLayout,
} from "@/lib/card-layout";
import type { CustomChart } from "@/lib/custom-charts";

type Ctx = {
  layout: CardLayout;
  /** Admins only. */
  canCustomize: boolean;
  customizing: boolean;
  setCustomizing: (on: boolean) => void;
  hideCard: (page: string, label: string, scope: "page" | "everywhere") => void;
  hideBand: (page: string, title: string) => void;
  hideIntegration: (integration: string) => void;
  /** Saves one section's cards in this order (card keys). */
  reorderSection: (page: string, keys: string[]) => void;
  /** Back to the page's built-in card order. */
  resetOrder: (page: string) => void;
  /** Adds a chart to a page, or updates one with the same id. */
  saveChart: (chart: CustomChart) => void;
  removeChart: (id: string) => void;
  /** Connected integrations by id (plus "payments" if any processor is). */
  connected: ReadonlySet<string>;
};

const CardLayoutCtx = createContext<Ctx | null>(null);

/** Null outside the app shell (e.g. the public landing page), where cards
 *  simply render as given. */
export function useCardLayout(): Ctx | null {
  return useContext(CardLayoutCtx);
}

const PROCESSORS = ["stripe", "whop", "fanbasis", "paypal", "wise"];

export function CardLayoutProvider({ children }: { children: React.ReactNode }) {
  const { data: org } = useCurrentOrg();
  const orgId = (org as { org_id?: string } | undefined)?.org_id;
  const { devBypass } = useAuth();
  const { isAdmin } = useRole();
  const qc = useQueryClient();
  const getSettings = useServerFn(getWorkspaceSettingsFn);
  const updateSettings = useServerFn(updateWorkspaceSettingsFn);
  const [customizing, setCustomizing] = useState(false);
  const [devLayout, setDevLayout] = useState<CardLayout>(EMPTY_LAYOUT);

  const { data: settings } = useQuery({
    queryKey: ["workspace-settings", orgId, devBypass],
    enabled: !!orgId && !devBypass,
    queryFn: () => getSettings({ data: { orgId: orgId! } }),
  });
  const layout = devBypass ? devLayout : parseLayout(settings?.layout);

  const { data: connectorRows = [] } = useQuery({
    queryKey: ["card-layout-connections", orgId],
    enabled: !!orgId && !devBypass,
    queryFn: async () => {
      // State only — never the stored config, which can hold provider keys.
      const [{ data }, { data: lines }] = await Promise.all([
        supabase.from("connector_connections").select("connector_id, state").eq("org_id", orgId!),
        // Twilio and Sendblue are set up as phone lines, not connector rows.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- crm_* is ahead of the generated types
        (supabase as any)
          .from("crm_communication_accounts")
          .select("provider")
          .eq("org_id", orgId!)
          .eq("connection_status", "connected")
          .in("provider", ["twilio", "sendblue"]),
      ]);
      return [
        ...((data ?? []) as Array<{ connector_id: string; state: string }>),
        ...((lines ?? []) as Array<{ provider: string }>).map((l) => ({
          connector_id: l.provider,
          state: "connected",
        })),
      ];
    },
  });
  const connected = useMemo(() => {
    const set = new Set(
      connectorRows.filter((r) => r.state === "connected").map((r) => r.connector_id),
    );
    if (PROCESSORS.some((p) => set.has(p))) set.add("payments");
    return set;
  }, [connectorRows]);

  const save = useMutation({
    mutationFn: (next: CardLayout) => updateSettings({ data: { orgId: orgId!, layout: next } }),
    onMutate: (next) => {
      // Optimistic: the card disappears the moment it's hidden.
      qc.setQueryData(["workspace-settings", orgId, devBypass], (old: unknown) =>
        old ? { ...(old as object), layout: next } : old,
      );
    },
    onSuccess: (saved) => qc.setQueryData(["workspace-settings", orgId, devBypass], saved),
    onError: (e) => {
      toast.error(e instanceof Error ? e.message : "Couldn't save the layout");
      qc.invalidateQueries({ queryKey: ["workspace-settings", orgId] });
    },
  });

  const apply = useCallback(
    (next: CardLayout) => {
      if (devBypass) setDevLayout(next);
      else save.mutate(next);
    },
    [devBypass, save],
  );

  const value: Ctx = {
    layout,
    canCustomize: isAdmin,
    customizing: isAdmin && customizing,
    setCustomizing,
    hideCard: (page, label, scope) => apply(toggleCard(layout, page, label, scope)),
    hideBand: (page, title) => apply(toggleBand(layout, page, title)),
    hideIntegration: (integration) => apply(toggleIntegration(layout, integration)),
    reorderSection: (page, keys) => apply(setSectionOrder(layout, page, keys)),
    resetOrder: (page) => apply(resetPageOrder(layout, page)),
    saveChart: (chart) => apply(saveChart(layout, chart)),
    removeChart: (id) => apply(removeChart(layout, id)),
    connected,
  };
  return <CardLayoutCtx.Provider value={value}>{children}</CardLayoutCtx.Provider>;
}
