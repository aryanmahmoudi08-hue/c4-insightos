/**
 * Checking that a webhook really came from Kit. Kit signs each delivery with
 * the endpoint's secret: X-Kit-Signature is `t=<unix seconds>,v1=<hex>`, the
 * hex being HMAC-SHA256 over `${t}.${raw body}` keyed with the whole secret
 * string (whsec_ prefix included). While a secret is rotated the header holds
 * one v1 per valid secret; any match passes. The raw body must be used as
 * received: re-serialised JSON won't match.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

/** How old a signed timestamp may be, either way, before it's refused. */
export const KIT_SIGNATURE_TOLERANCE_S = 5 * 60;

export function kitSignature(secret: string, timestamp: string, body: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

export function verifyKitSignature(
  secret: string | null | undefined,
  header: string | null,
  body: string,
  now: Date = new Date(),
): { ok: true } | { ok: false; reason: string } {
  if (!secret) return { ok: false, reason: "No signing secret stored for this connection" };
  if (!header) return { ok: false, reason: "Missing X-Kit-Signature" };
  const parts = header.split(",").map((p) => p.trim());
  const t = parts.find((p) => p.startsWith("t="))?.slice(2) ?? "";
  const sigs = parts.filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  const ts = Number(t);
  if (!t || !Number.isFinite(ts)) return { ok: false, reason: "Bad signature timestamp" };
  if (!sigs.length) return { ok: false, reason: "No v1 signature" };
  if (Math.abs(now.getTime() / 1000 - ts) > KIT_SIGNATURE_TOLERANCE_S)
    return { ok: false, reason: "Timestamp too old or in the future" };
  const expected = Buffer.from(kitSignature(secret, t, body));
  for (const sig of sigs) {
    const given = Buffer.from(sig);
    if (given.length === expected.length && timingSafeEqual(given, expected)) return { ok: true };
  }
  return { ok: false, reason: "Signature doesn't match" };
}
