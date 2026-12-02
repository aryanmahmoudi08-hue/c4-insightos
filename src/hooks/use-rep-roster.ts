import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { mockRepRoster } from "@/lib/dev-mock-data";
import { SETTER_ROSTER_ROLES } from "@/lib/payments-ledger";

export type RosterRep = {
  id: string;
  name: string;
  role: string;
  active: boolean;
  user_id?: string | null;
};

/** The workspace's closers and setters (team_members). The pickers offer
 *  active reps; names resolve for everyone, so a rep who has left still
 *  shows on the payments they sold. */
export function useRepRoster(orgId: string | undefined, devBypass: boolean) {
  const q = useQuery({
    queryKey: ["rep-roster", orgId, devBypass],
    enabled: devBypass || !!orgId,
    queryFn: async (): Promise<RosterRep[]> => {
      if (devBypass) return mockRepRoster().map((r) => ({ ...r, active: true }));
      const { data, error } = await supabase
        .from("team_members")
        .select("id, name, role, active, user_id")
        .eq("org_id", orgId!)
        .in("role", ["closer", ...SETTER_ROSTER_ROLES])
        .order("name");
      if (error) throw error;
      return (data ?? []) as RosterRep[];
    },
  });
  const all = q.data ?? [];
  return {
    all,
    closers: all.filter((r) => r.active && r.role === "closer"),
    setters: all.filter((r) => r.active && SETTER_ROSTER_ROLES.includes(r.role)),
    nameOf: (id: string | null | undefined) =>
      id ? all.find((r) => r.id === id)?.name : undefined,
    /** The roster entry for a signed-in user, if they're on it. */
    byUser: (userId: string | null | undefined) =>
      userId ? all.find((r) => r.user_id === userId) : undefined,
  };
}
