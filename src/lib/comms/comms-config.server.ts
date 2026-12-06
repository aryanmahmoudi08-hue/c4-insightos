/**
 * Provider credentials, read from server environment variables only. They
 * never go in the database, the client bundle, or a response body — a
 * status check reports WHICH variables are missing, never their values.
 *
 * Twilio (dialer)
 *   TWILIO_ACCOUNT_SID      AC…  the account
 *   TWILIO_AUTH_TOKEN       verifies Twilio's webhook signatures; also used
 *                           to fetch recordings
 *   TWILIO_API_KEY_SID      SK…  a Standard API key, signs browser tokens
 *   TWILIO_API_KEY_SECRET        its secret
 *   TWILIO_TWIML_APP_SID    AP…  the TwiML App whose Voice URL is
 *                                /api/public/twilio-dialer/connect
 *   TWILIO_WEBHOOK_BASE_URL https://… the exact public origin Twilio calls;
 *                           signatures are checked against it
 *
 * Sendblue (texting)
 *   SENDBLUE_API_KEY_ID     sb-api-key-id
 *   SENDBLUE_API_SECRET     sb-api-secret-key
 *   SENDBLUE_WEBHOOK_SECRET any long random string; it is part of the
 *                           webhook URL registered with Sendblue, and a
 *                           callback without it is rejected
 *   (base URL: TWILIO_WEBHOOK_BASE_URL, else APP_URL, else Vercel's domain)
 *
 * Resend (email)
 *   RESEND_API_KEY          re_…  a Full access key: Ascend OS adds and checks
 *                           each workspace's sending domain through it
 *   RESEND_WEBHOOK_SECRET   whsec_…  the signing secret of the webhook added
 *                           in Resend for /api/public/resend; deliveries,
 *                           bounces and replies are verified with it
 *   (unsubscribe links use the same base URL as above)
 */

const env = (k: string) => (process.env[k] ?? "").trim();

export function publicBaseUrl(): string | null {
  const explicit = env("TWILIO_WEBHOOK_BASE_URL") || env("APP_URL");
  if (explicit) return explicit.replace(/\/+$/, "");
  const vercel = env("VERCEL_PROJECT_PRODUCTION_URL");
  return vercel ? `https://${vercel}` : null;
}

export type TwilioConfig = {
  accountSid: string;
  authToken: string;
  apiKeySid: string;
  apiKeySecret: string;
  twimlAppSid: string;
  baseUrl: string;
};

export function twilioConfig():
  { ok: true; config: TwilioConfig } | { ok: false; missing: string[] } {
  const vals = {
    TWILIO_ACCOUNT_SID: env("TWILIO_ACCOUNT_SID"),
    TWILIO_AUTH_TOKEN: env("TWILIO_AUTH_TOKEN"),
    TWILIO_API_KEY_SID: env("TWILIO_API_KEY_SID"),
    TWILIO_API_KEY_SECRET: env("TWILIO_API_KEY_SECRET"),
    TWILIO_TWIML_APP_SID: env("TWILIO_TWIML_APP_SID"),
    TWILIO_WEBHOOK_BASE_URL: env("TWILIO_WEBHOOK_BASE_URL").replace(/\/+$/, ""),
  };
  const missing = Object.entries(vals)
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (missing.length) return { ok: false, missing };
  return {
    ok: true,
    config: {
      accountSid: vals.TWILIO_ACCOUNT_SID,
      authToken: vals.TWILIO_AUTH_TOKEN,
      apiKeySid: vals.TWILIO_API_KEY_SID,
      apiKeySecret: vals.TWILIO_API_KEY_SECRET,
      twimlAppSid: vals.TWILIO_TWIML_APP_SID,
      baseUrl: vals.TWILIO_WEBHOOK_BASE_URL,
    },
  };
}

export type SendblueConfig = {
  apiKeyId: string;
  apiSecret: string;
  webhookSecret: string;
  baseUrl: string;
};

export function sendblueConfig():
  { ok: true; config: SendblueConfig } | { ok: false; missing: string[] } {
  const base = publicBaseUrl();
  const vals = {
    SENDBLUE_API_KEY_ID: env("SENDBLUE_API_KEY_ID"),
    SENDBLUE_API_SECRET: env("SENDBLUE_API_SECRET"),
    SENDBLUE_WEBHOOK_SECRET: env("SENDBLUE_WEBHOOK_SECRET"),
  };
  const missing = Object.entries(vals)
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (!base) missing.push("TWILIO_WEBHOOK_BASE_URL or APP_URL");
  if (missing.length) return { ok: false, missing };
  return {
    ok: true,
    config: {
      apiKeyId: vals.SENDBLUE_API_KEY_ID,
      apiSecret: vals.SENDBLUE_API_SECRET,
      webhookSecret: vals.SENDBLUE_WEBHOOK_SECRET,
      baseUrl: base!,
    },
  };
}

export type ResendConfig = { apiKey: string; webhookSecret: string; baseUrl: string };

export function resendConfig():
  { ok: true; config: ResendConfig } | { ok: false; missing: string[] } {
  const base = publicBaseUrl();
  const vals = {
    RESEND_API_KEY: env("RESEND_API_KEY"),
    RESEND_WEBHOOK_SECRET: env("RESEND_WEBHOOK_SECRET"),
  };
  const missing = Object.entries(vals)
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (!base) missing.push("TWILIO_WEBHOOK_BASE_URL or APP_URL");
  if (missing.length) return { ok: false, missing };
  return {
    ok: true,
    config: {
      apiKey: vals.RESEND_API_KEY,
      webhookSecret: vals.RESEND_WEBHOOK_SECRET,
      baseUrl: base!,
    },
  };
}

/** Constant-time string compare, for webhook secrets. */
export function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
