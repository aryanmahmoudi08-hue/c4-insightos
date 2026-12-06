/**
 * Resend's API, the parts Ascend OS uses (resend.com/docs/api-reference):
 *   POST /emails                    send (Idempotency-Key honoured for 24h)
 *   POST /domains, GET /domains/:id, POST /domains/:id/verify, GET /domains
 *   GET  /emails/receiving/:id      a received email's body (the webhook only
 *                                   carries who/what, never the content)
 * Resend refuses requests without a User-Agent, so every call sends one.
 * The key stays on the server; it is never returned or logged.
 */
import { resendConfig } from "./comms-config.server";

const API = "https://api.resend.com";

export type ResendError = { ok: false; httpStatus: number; error: string };

async function call<T>(
  path: string,
  init: { method?: string; body?: unknown; idempotencyKey?: string } = {},
): Promise<{ ok: true; data: T } | ResendError> {
  const cfg = resendConfig();
  if (!cfg.ok) return { ok: false, httpStatus: 0, error: "Email isn't set up." };
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${cfg.config.apiKey}`,
        "User-Agent": "AscendOS/1.0",
        ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(init.idempotencyKey ? { "Idempotency-Key": init.idempotencyKey } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch (err) {
    return {
      ok: false,
      httpStatus: 0,
      error: `Couldn't reach Resend: ${String(err).slice(0, 160)}`,
    };
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const message = typeof body.message === "string" ? body.message : `HTTP ${res.status}`;
    return {
      ok: false,
      httpStatus: res.status,
      error:
        res.status === 401 || res.status === 403
          ? `Resend refused the API key (${message}). It needs Full access.`
          : res.status === 429
            ? "Resend is rate limiting. Try again in a moment."
            : message.slice(0, 300),
    };
  }
  return { ok: true, data: body as T };
}

export type SendEmailInput = {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
  headers?: Record<string, string>;
  tags?: Array<{ name: string; value: string }>;
  idempotencyKey: string;
};
export type SendEmailResult = { ok: true; id: string } | ResendError;

export async function resendSend(input: SendEmailInput): Promise<SendEmailResult> {
  const r = await call<{ id?: string }>("/emails", {
    method: "POST",
    idempotencyKey: input.idempotencyKey,
    body: {
      from: input.from,
      to: [input.to],
      subject: input.subject,
      text: input.text,
      html: input.html,
      ...(input.replyTo ? { reply_to: input.replyTo } : {}),
      ...(input.headers ? { headers: input.headers } : {}),
      ...(input.tags ? { tags: input.tags } : {}),
    },
  });
  if (!r.ok) return r;
  if (!r.data.id) return { ok: false, httpStatus: 200, error: "Resend didn't return an email id." };
  return { ok: true, id: r.data.id };
}

export type DnsRecord = {
  record: string;
  name: string;
  type: string;
  value: string;
  ttl?: string | number;
  status?: string;
  priority?: number;
};
export type ResendDomain = {
  id: string;
  name: string;
  status: string;
  region?: string;
  records?: DnsRecord[];
  capabilities?: { sending?: string; receiving?: string };
};

export async function resendCreateDomain(name: string) {
  return call<ResendDomain>("/domains", {
    method: "POST",
    body: { name, capabilities: { sending: "enabled", receiving: "enabled" } },
  });
}
export const resendGetDomain = (id: string) =>
  call<ResendDomain>(`/domains/${encodeURIComponent(id)}`);
export const resendVerifyDomain = (id: string) =>
  call<{ id: string }>(`/domains/${encodeURIComponent(id)}/verify`, { method: "POST" });
export const resendListDomains = () => call<{ data?: ResendDomain[] }>("/domains?limit=100");

export type ReceivedEmail = {
  id: string;
  from?: string;
  to?: string[];
  subject?: string;
  text?: string | null;
  html?: string | null;
  message_id?: string;
  headers?: Record<string, unknown>;
};
export const resendGetReceived = (id: string) =>
  call<ReceivedEmail>(`/emails/receiving/${encodeURIComponent(id)}`);

/** A real, read-only call that proves the key works and can manage domains. */
export async function testResend(): Promise<{ ok: boolean; detail: string }> {
  const cfg = resendConfig();
  if (!cfg.ok) return { ok: false, detail: `Missing ${cfg.missing.join(", ")}` };
  const r = await resendListDomains();
  if (r.ok) return { ok: true, detail: "Resend accepted the API key." };
  return { ok: false, detail: r.error };
}
