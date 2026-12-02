import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAuth, useCurrentOrg } from "@/hooks/use-auth";
import {
  DEFAULT_WORKSPACE_SETTINGS,
  getWorkspaceSettingsFn,
  type CommissionSettingsT,
} from "@/lib/workspace-settings.functions";

/** The workspace's commission rates (Settings → Commissions). A role whose
 *  rate is null has no payout line at all. */
export function useCommissions(): CommissionSettingsT {
  const { data: org } = useCurrentOrg();
  const orgId = (org as { org_id?: string } | undefined)?.org_id;
  const { devBypass } = useAuth();
  const getSettings = useServerFn(getWorkspaceSettingsFn);
  // Same key as every other workspace-settings reader, so it shares the cache.
  const { data } = useQuery({
    queryKey: ["workspace-settings", orgId, devBypass],
    enabled: !!orgId && !devBypass,
    queryFn: () => getSettings({ data: { orgId: orgId! } }),
  });
  return data?.commissions ?? DEFAULT_WORKSPACE_SETTINGS.commissions;
}
