/**
 * Sendblue (iMessage / SMS): sending, and recording texts on the lead's
 * thread. API per docs.sendblue.com:
 *   POST https://api.sendblue.com/api/send-message
 *   headers sb-api-key-id / sb-api-secret-key
 *   body { number, content, from_number, status_callback }
 * Keys are server-side only — Sendblue refuses browser requests outright.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { sendblueConfig, type SendblueConfig } from "./comms-config.server";
import { toE164 } from "./phone";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- crm_* and sms_* tables are ahead of the generated types
export const db = supabaseAdmin as any;

const API = "https://api.sendblue.com";

const authHeaders = (c: SendblueConfig) => ({
  "sb-api-key-id": c.apiKeyId,
  "sb-api-secret-key": c.apiSecret,
});

export function sendblueWebhookUrl(c: SendblueConfig, event: "receive" | "status") {
  return `${c.baseUrl}/api/public/sendblue/${event}?token=${encodeURIComponent(c.webhookSecret)}`;
}

export type SendResult =
  | { ok: true; messageHandle: string | null; status: string | null }
  | { ok: false; httpStatus: number; errorKey: string | null; error: string };

export async function sendblueSend(input: {
  to: string;
  content: string;
  fromNumber: string;
}): Promise<SendResult> {
  const cfg = sendblueConfig();
  if (!cfg.ok)
    return {
      ok: false,
      httpStatus: 0,
      errorKey: "NOT_CONFIGURED",
      error: "Sendblue is not set up.",
    };
  let res: Response;
  try {
    res = await fetch(`${API}/api/send-message`, {
      method: "POST",
      headers: { ...authHeaders(cfg.config), "content-type": "application/json" },
      body: JSON.stringify({
        number: input.to,
        content: input.content,
        from_number: input.fromNumber,
        status_callback: sendblueWebhookUrl(cfg.config, "status"),
      }),
    });
  } catch (err) {
    return { ok: false, httpStatus: 0, errorKey: "NETWORK", error: String(err).slice(0, 300) };
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const status = typeof body.status === "string" ? body.status : null;
  if (!res.ok || status === "DECLINED" || status === "ERROR") {
    return {
      ok: false,
      httpStatus: res.status,
      errorKey: (body.error_key as string) ?? (res.status === 429 ? "RATE_LIMITED" : null),
      error: String(
        body.error_reason ?? body.error_message ?? body.message ?? `HTTP ${res.status}`,
      ).slice(0, 300),
    };
  }
  return { ok: true, messageHandle: (body.message_handle as string) ?? null, status };
}

/** A real, read-only call to prove the keys work. */
export async function testSendblue(): Promise<{ ok: boolean; detail: string }> {
  const cfg = sendblueConfig();
  if (!cfg.ok) return { ok: false, detail: `Missing ${cfg.missing.join(", ")}` };
  try {
    const res = await fetch(`${API}/api/account/webhooks`, { headers: authHeaders(cfg.config) });
    if (res.ok) return { ok: true, detail: "Sendblue accepted the API keys." };
    return {
      ok: false,
      detail:
        res.status === 401 || res.status === 403
          ? "Sendblue rejected the API key ID or secret."
          : `Sendblue answered HTTP ${res.status}.`,
    };
  } catch (err) {
    return { ok: false, detail: `Could not reach Sendblue: ${String(err).slice(0, 120)}` };
  }
}

/** The workspace's Sendblue line a blast or reply goes out on. */
export async function sendblueLine(orgId: string) {
  const { data } = await db
    .from("crm_communication_accounts")
    .select("id, address_value")
    .eq("org_id", orgId)
    .eq("provider", "sendblue")
    .eq("connection_status", "connected")
    .order("is_default", { ascending: false })
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  return (data as { id: string; address_value: string } | null) ?? null;
}

/** The connected line a Sendblue webhook is about, and so its workspace. */
export async function lineByNumber(number: string | null | undefined) {
  const n = toE164(number);
  if (!n) return null;
  const { data } = await db
    .from("crm_communication_accounts")
    .select("id, org_id, address_value")
    .eq("provider", "sendblue")
    .eq("address_value", n)
    .eq("connection_status", "connected")
    .maybeSingle();
  return (data as { id: string; org_id: string; address_value: string } | null) ?? null;
}

/** The lead with this number, matched on the digits however it was typed. */
export async function leadByPhone(orgId: string, phone: string) {
  const last10 = phone.replace(/\D/g, "").slice(-10);
  if (last10.length < 10) return null;
  const pattern = `%${last10.slice(0, 3)}%${last10.slice(3, 6)}%${last10.slice(6)}`;
  const { data } = await db
    .from("leads")
    .select("id, full_name, phone")
    .eq("org_id", orgId)
    .ilike("phone", pattern) // digits only: no wildcards to escape
    .order("created_at", { ascending: false })
    .limit(5);
  const exact = (
    (data ?? []) as Array<{ id: string; full_name: string | null; phone: string }>
  ).find((l) => toE164(l.phone) === phone);
  return exact ?? null;
}

/** The thread for this number on this line, created on first contact. */
export async function ensureSmsThread(
  line: { id: string; org_id: string; address_value: string },
  phone: string,
  leadId: string | null,
) {
  const externalThreadId = `sms:${phone}:${line.address_value}`;
  const { data: existing } = await db
    .from("crm_communication_threads")
    .select("id, legacy_lead_id")
    .eq("account_id", line.id)
    .eq("external_thread_id", externalThreadId)
    .maybeSingle();
  if (existing) {
    if (!existing.legacy_lead_id && leadId)
      await db
        .from("crm_communication_threads")
        .update({ legacy_lead_id: leadId })
        .eq("id", existing.id);
    return existing.id as string;
  }
  const { data: created, error } = await db
    .from("crm_communication_threads")
    .insert({
      org_id: line.org_id,
      account_id: line.id,
      channel: "sms",
      external_thread_id: externalThreadId,
      legacy_lead_id: leadId,
      status: "open",
      metadata: { phone, line: line.address_value },
    })
    .select("id")
    .single();
  if (error?.code === "23505") return ensureSmsThread(line, phone, leadId);
  if (error) throw new Error(error.message);
  return created.id as string;
}

export async function isOptedOut(orgId: string, phone: string) {
  const { data } = await db
    .from("sms_opt_outs")
    .select("id")
    .eq("org_id", orgId)
    .eq("phone", phone)
    .maybeSingle();
  return !!data;
}

export async function optOut(
  orgId: string,
  phone: string,
  source: "reply" | "provider" | "manual",
) {
  await db
    .from("sms_opt_outs")
    .upsert(
      { org_id: orgId, phone, source },
      { onConflict: "org_id,phone", ignoreDuplicates: true },
    );
  // Nothing still queued may go to them.
  await db
    .from("sms_blast_recipients")
    .update({ status: "skipped", skip_reason: "opted out", updated_at: new Date().toISOString() })
    .eq("org_id", orgId)
    .eq("phone", phone)
    .eq("status", "queued");
}

export async function optIn(orgId: string, phone: string) {
  await db
    .from("sms_opt_outs")
    .delete()
    .eq("org_id", orgId)
    .eq("phone", phone)
    .eq("source", "reply");
}
