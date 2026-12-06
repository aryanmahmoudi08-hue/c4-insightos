/**
 * The Twilio dialer's server side: who may dial, the browser token, and the
 * call session a dial runs under.
 *
 * A call is placed in two steps so the browser never decides who is called:
 *   1. startDialerCall() — the rep's session asks to call a lead. The lead's
 *      number is read here, from the lead row, and stored on a new
 *      crm_call_sessions row owned by that rep.
 *   2. The browser connects with only the session id. Twilio then asks
 *      /api/public/twilio-dialer/connect what to do; that handler checks the
 *      session belongs to the identity Twilio authenticated and dials the
 *      number stored in step 1 — so a tampered session id can neither dial
 *      an arbitrary number nor reuse someone else's call.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { allRoles } from "../permissions";
import { markLeadWorked, prepareContact } from "../lead-claims.server";
import { twilioConfig } from "./comms-config.server";
import { buildVoiceAccessToken, voiceIdentityForUser } from "./twilio-voice-token";
import { formatPhone, toE164 } from "./phone";

// crm_* tables are ahead of the generated types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const db = supabaseAdmin as any;

/** How long a started session may wait for the browser to connect. */
export const SESSION_CONNECT_WINDOW_MS = 10 * 60_000;

export async function memberRoles(orgId: string, userId: string): Promise<string[] | null> {
  const { data } = await db
    .from("memberships")
    .select("role, additional_roles")
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .maybeSingle();
  return data ? allRoles(data.role, data.additional_roles) : null;
}

/** Everyone but a read-only viewer can place calls. */
export async function assertCanDial(orgId: string, userId: string) {
  const roles = await memberRoles(orgId, userId);
  if (!roles) throw new Error("You are not a member of this workspace.");
  if (roles.every((r) => r === "viewer")) throw new Error("Viewers can't place calls.");
}

/** The workspace's Twilio number calls go out from. */
export async function callerIdLine(orgId: string) {
  const { data } = await db
    .from("crm_communication_accounts")
    .select("id, address_value, is_default")
    .eq("org_id", orgId)
    .eq("provider", "twilio")
    .eq("channel", "voice")
    .eq("connection_status", "connected")
    .order("is_default", { ascending: false })
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  return (data as { id: string; address_value: string } | null) ?? null;
}

export async function dialerStatus(orgId: string) {
  const cfg = twilioConfig();
  const line = await callerIdLine(orgId);
  return {
    ready: cfg.ok && !!line,
    missingEnv: cfg.ok ? [] : cfg.missing,
    callerId: line ? formatPhone(line.address_value) : null,
    hasLine: !!line,
  };
}

export async function voiceToken(orgId: string, userId: string) {
  await assertCanDial(orgId, userId);
  const cfg = twilioConfig();
  if (!cfg.ok) throw new Error(`The dialer is not set up yet (missing ${cfg.missing.join(", ")}).`);
  const identity = voiceIdentityForUser(userId);
  return {
    token: buildVoiceAccessToken({
      accountSid: cfg.config.accountSid,
      apiKeySid: cfg.config.apiKeySid,
      apiKeySecret: cfg.config.apiKeySecret,
      twimlAppSid: cfg.config.twimlAppSid,
      identity,
      ttlSeconds: 3600,
    }),
    identity,
    expiresInSeconds: 3600,
  };
}

export async function startDialerCall(orgId: string, userId: string, leadId: string) {
  await assertCanDial(orgId, userId);
  const cfg = twilioConfig();
  if (!cfg.ok) throw new Error(`The dialer is not set up yet (missing ${cfg.missing.join(", ")}).`);
  const line = await callerIdLine(orgId);
  if (!line) throw new Error("Add your Twilio phone number on Integrations before calling.");

  // May this rep call them? A new lead in the pool is claimed by calling it.
  const { lead } = await prepareContact(supabaseAdmin, { orgId, leadId, userId });
  const to = toE164(lead.phone);
  if (!to)
    throw new Error(
      lead.phone
        ? `Can't dial "${lead.phone}" — not a valid number.`
        : "This lead has no phone number.",
    );

  const { data: session, error } = await db
    .from("crm_call_sessions")
    .insert({
      org_id: orgId,
      account_id: line.id,
      legacy_lead_id: lead.id,
      provider: "twilio",
      direction: "outbound",
      status: "queued",
      from_address: line.address_value,
      to_address: to,
      created_by: userId,
      metadata: { source: "dialer" },
    })
    .select("id")
    .single();
  if (error) throw new Error(`Could not start the call: ${error.message}`);
  // A dial from the dialer is reaching out: the lead is now theirs.
  await markLeadWorked(supabaseAdmin, { orgId, leadId, userId, via: "call" });
  return {
    sessionId: session.id as string,
    to: formatPhone(to),
    leadName: lead.full_name as string | null,
  };
}

/** A rep's outcome note on their own call, after it ends. */
export async function saveCallDisposition(
  orgId: string,
  userId: string,
  sessionId: string,
  disposition: string,
  notes: string | null,
) {
  const { data, error } = await db
    .from("crm_call_sessions")
    .update({ disposition, notes, updated_at: new Date().toISOString() })
    .eq("org_id", orgId)
    .eq("id", sessionId)
    .eq("created_by", userId)
    .select("id")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Call not found.");
}
