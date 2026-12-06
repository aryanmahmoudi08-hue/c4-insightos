/**
 * Checking that a webhook really came from Resend. Resend signs with Svix:
 * HMAC-SHA256 over `${svix-id}.${svix-timestamp}.${raw body}`, keyed with the
 * base64 part of the whsec_ secret, sent base64-encoded as "v1,<sig>" in
 * svix-signature (several, space-separated, while a secret is rotated).
 * The raw body must be used as received: re-serialised JSON won't match.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

/** How old a signed timestamp may be, either way, before it's refused. */
export const SIGNATURE_TOLERANCE_S = 5 * 60;

export type SvixHeaders = { id: string | null; timestamp: string | null; signature: string | null };

export function svixSignature(secret: string, id: string, timestamp: string, body: string) {
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  return createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
}

export function verifySvix(
  secret: string,
  headers: SvixHeaders,
  body: string,
  now: Date = new Date(),
): { ok: true } | { ok: false; reason: string } {
  const { id, timestamp, signature } = headers;
  if (!secret) return { ok: false, reason: "No webhook secret set" };
  if (!id || !timestamp || !signature) return { ok: false, reason: "Missing signature headers" };
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return { ok: false, reason: "Bad timestamp" };
  if (Math.abs(now.getTime() / 1000 - ts) > SIGNATURE_TOLERANCE_S)
    return { ok: false, reason: "Timestamp too old or in the future" };
  const expected = Buffer.from(svixSignature(secret, id, timestamp, body));
  for (const part of signature.split(" ")) {
    const [version, sig] = part.split(",", 2);
    if (version !== "v1" || !sig) continue;
    const given = Buffer.from(sig);
    if (given.length === expected.length && timingSafeEqual(given, expected)) return { ok: true };
  }
  return { ok: false, reason: "Signature doesn't match" };
}
