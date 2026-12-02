/**
 * Server-side check of Access Control permissions, for server functions
 * that write data a role may or may not be allowed to touch. Reads the
 * same memberships / member_permissions / role_permissions rows the
 * Access Control page writes, and resolves them with effectivePerm.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { allRoles, effectivePerm } from "./permissions";

// member_permissions / role_permissions / additional_roles are ahead of the generated types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseAdmin as any;

export async function resourcePermission(
  orgId: string,
  userId: string,
  resource: string,
): Promise<{ member: boolean; can_view: boolean; can_edit: boolean }> {
  const { data: membership } = await db
    .from("memberships")
    .select("role, additional_roles")
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!membership) return { member: false, can_view: false, can_edit: false };
  // allRoles keeps only roles in the app_role enum, owner included.
  const roles = allRoles(membership.role, membership.additional_roles);
  const [{ data: override }, { data: roleRows }] = await Promise.all([
    db
      .from("member_permissions")
      .select("can_view, can_edit")
      .eq("org_id", orgId)
      .eq("user_id", userId)
      .eq("resource", resource)
      .maybeSingle(),
    db
      .from("role_permissions")
      .select("role, resource, can_view, can_edit")
      .eq("org_id", orgId)
      .eq("resource", resource)
      .in("role", roles),
  ]);
  return { member: true, ...effectivePerm(roles, resource, override ?? null, roleRows ?? []) };
}
