/**
 * Setting up calling and texting: what is configured, real connection tests
 * against Twilio and Sendblue, and the workspace's phone lines.
 *
 * The tests are real API calls with the real keys, so "connected" on the
 * Integrations page means the provider accepted them — not that a variable
 * merely exists.
 */
import { memberRoles, db } from "./dialer.server";
import { publicBaseUrl, sendblueConfig, twilioConfig } from "./comms-config.server";
import { sendblueWebhookUrl, testSendblue } from "./sendblue.server";
import { formatPhone, toE164 } from "./phone";

async function assertAdmin(orgId: string, userId: string) {
  const roles = await memberRoles(orgId, userId);
  if (!roles?.some((r) => r === "owner" || r === "admin"))
    throw new Error("Only owners and admins can change calling and texting.");
}

/** Basic auth with an API key (the key SID is the username). */
const twilioAuth = (key: string, secret: string) =>
  `Basic ${Buffer.from(`${key}:${secret}`).toString("base64")}`;

export async function commsSetup(orgId: string, userId: string) {
  const roles = await memberRoles(orgId, userId);
  if (!roles) throw new Error("Forbidden");
  const isAdmin = roles.some((r) => r === "owner" || r === "admin");
  const tw = twilioConfig();
  const sb = sendblueConfig();
  const base = publicBaseUrl();
  const { data: lines } = await db
    .from("crm_communication_accounts")
    .select("id, provider, channel, address_value, is_default, connection_status, created_at")
    .eq("org_id", orgId)
    .in("provider", ["twilio", "sendblue"])
    .neq("connection_status", "disabled")
    .order("created_at", { ascending: true });
  return {
    twilio: {
      missingEnv: tw.ok ? [] : tw.missing,
      voiceUrl: base ? `${base}/api/public/twilio-dialer/connect` : null,
      inboundUrls: base
        ? {
            sms: `${base}/api/public/twilio/sms`,
            voice: `${base}/api/public/twilio/voice`,
          }
        : null,
    },
    sendblue: {
      missingEnv: sb.ok ? [] : sb.missing,
      // Contains the webhook secret: admins only, who paste it into Sendblue.
      receiveUrl: sb.ok && isAdmin ? sendblueWebhookUrl(sb.config, "receive") : null,
    },
    lines: (
      (lines ?? []) as Array<{
        id: string;
        provider: string;
        channel: string;
        address_value: string;
        is_default: boolean;
        connection_status: string;
      }>
    ).map((l) => ({ ...l, display: formatPhone(l.address_value) })),
    isAdmin,
  };
}

export async function testConnection(
  orgId: string,
  userId: string,
  provider: "twilio" | "sendblue",
) {
  await assertAdmin(orgId, userId);
  if (provider === "sendblue") return testSendblue();
  const cfg = twilioConfig();
  if (!cfg.ok) return { ok: false, detail: `Missing ${cfg.missing.join(", ")}` };
  const { accountSid, apiKeySid, apiKeySecret, twimlAppSid, baseUrl } = cfg.config;
  const Authorization = twilioAuth(apiKeySid, apiKeySecret);
  try {
    const acct = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}.json`, {
      headers: { Authorization },
    });
    if (acct.status === 401 || acct.status === 403 || acct.status === 404)
      return {
        ok: false,
        detail:
          "Twilio rejected the Account SID / API key pair. Check TWILIO_ACCOUNT_SID, TWILIO_API_KEY_SID and TWILIO_API_KEY_SECRET.",
      };
    if (!acct.ok) return { ok: false, detail: `Twilio answered HTTP ${acct.status}.` };
    const app = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Applications/${twimlAppSid}.json`,
      { headers: { Authorization } },
    );
    if (!app.ok)
      return {
        ok: false,
        detail: `TwiML App ${twimlAppSid} was not found on this Twilio account.`,
      };
    const appBody = (await app.json()) as { voice_url?: string | null };
    const expected = `${baseUrl}/api/public/twilio-dialer/connect`;
    if ((appBody.voice_url ?? "").replace(/\/+$/, "") !== expected)
      return {
        ok: false,
        detail: `The TwiML App's Voice URL is "${appBody.voice_url || "(empty)"}". Set it to ${expected} (HTTP POST).`,
      };
    return { ok: true, detail: "Twilio accepted the keys and the TwiML App points at AscendOS." };
  } catch (err) {
    return { ok: false, detail: `Could not reach Twilio: ${String(err).slice(0, 120)}` };
  }
}

export async function addLine(
  orgId: string,
  userId: string,
  provider: "twilio" | "sendblue",
  rawNumber: string,
) {
  await assertAdmin(orgId, userId);
  const number = toE164(rawNumber);
  if (!number) throw new Error("That isn't a valid phone number.");

  if (provider === "twilio") {
    // Only a number this Twilio account owns can be a caller ID.
    const cfg = twilioConfig();
    if (!cfg.ok) throw new Error(`Set up Twilio first (missing ${cfg.missing.join(", ")}).`);
    const { accountSid, apiKeySid, apiKeySecret } = cfg.config;
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(number)}`,
      { headers: { Authorization: twilioAuth(apiKeySid, apiKeySecret) } },
    );
    if (!res.ok) throw new Error(`Twilio answered HTTP ${res.status} checking that number.`);
    const body = (await res.json()) as { incoming_phone_numbers?: unknown[] };
    if (!body.incoming_phone_numbers?.length)
      throw new Error(`${formatPhone(number)} isn't a number on this Twilio account.`);
  }

  const channel = provider === "twilio" ? "voice" : "sms";
  const { data: existing } = await db
    .from("crm_communication_accounts")
    .select("id")
    .eq("provider", provider)
    .eq("address_value", number)
    .neq("connection_status", "disabled")
    .maybeSingle();
  if (existing) throw new Error("That number is already connected.");
  const { data: current } = await db
    .from("crm_communication_accounts")
    .select("id")
    .eq("org_id", orgId)
    .eq("channel", channel)
    .eq("is_default", true)
    .eq("connection_status", "connected")
    .maybeSingle();
  const { error } = await db.from("crm_communication_accounts").insert({
    org_id: orgId,
    provider,
    channel,
    address_value: number,
    display_name: provider === "twilio" ? "Twilio dialer line" : "Sendblue line",
    connection_status: "connected",
    is_default: !current,
    created_by: userId,
  });
  if (error) throw new Error(error.message);
}

export async function removeLine(orgId: string, userId: string, lineId: string) {
  await assertAdmin(orgId, userId);
  const { error } = await db
    .from("crm_communication_accounts")
    .update({
      connection_status: "disabled",
      is_default: false,
      updated_at: new Date().toISOString(),
    })
    .eq("org_id", orgId)
    .eq("id", lineId);
  if (error) throw new Error(error.message);
}
