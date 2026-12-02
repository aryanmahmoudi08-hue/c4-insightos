import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { memberRoles } from "./comms/dialer.server";

const MANAGERS = ["owner", "admin", "sales_manager", "growth_ops"];

function newToken() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The workspace's hiring-form token, made on first ask. Kept apart from the
 *  general ingest token so a URL pasted into a form builder can only ever
 *  create applicants. */
export async function hiringFormToken(orgId: string, userId: string, rotate: boolean) {
  const roles = await memberRoles(orgId, userId);
  if (!roles?.some((r) => MANAGERS.includes(r)))
    throw new Error(
      "Only owners, admins, sales managers and growth ops can connect a hiring form.",
    );
  const { data: org, error } = await supabaseAdmin
    .from("organizations")
    .select("settings")
    .eq("id", orgId)
    .single();
  if (error) throw new Error(error.message);
  const settings = (org.settings ?? {}) as Record<string, unknown>;
  let token = typeof settings.hiring_form_token === "string" ? settings.hiring_form_token : "";
  if (!token || rotate) {
    token = newToken();
    const { error: upErr } = await supabaseAdmin
      .from("organizations")
      .update({ settings: { ...settings, hiring_form_token: token } as never })
      .eq("id", orgId);
    if (upErr) throw new Error(upErr.message);
  }
  return { token };
}
