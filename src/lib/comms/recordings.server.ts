/**
 * Playing a call recording. Twilio serves recording audio behind the
 * account's credentials, so the browser cannot load it directly. A member
 * asks for a link; the link is this app's own route, signed and good for
 * ten minutes, which fetches the audio from Twilio and streams it back.
 */
import { createHmac } from "node:crypto";
import { db, memberRoles } from "./dialer.server";
import { safeEqual, twilioConfig } from "./comms-config.server";

const LINK_TTL_S = 600;

export function signRecording(id: string, exp: number, key: string) {
  return createHmac("sha256", key).update(`recording:${id}:${exp}`).digest("base64url");
}

export function verifyRecordingSignature(
  id: string,
  exp: number,
  sig: string,
  key: string,
  now = Date.now(),
) {
  if (!Number.isFinite(exp) || exp * 1000 < now) return false;
  return safeEqual(sig, signRecording(id, exp, key));
}

export async function recordingLink(orgId: string, userId: string, recordingId: string) {
  if (!(await memberRoles(orgId, userId))) throw new Error("Forbidden");
  const cfg = twilioConfig();
  if (!cfg.ok) throw new Error("Twilio is not configured.");
  const { data } = await db
    .from("crm_call_recordings")
    .select("id, status")
    .eq("org_id", orgId)
    .eq("id", recordingId)
    .maybeSingle();
  if (!data) throw new Error("Recording not found.");
  if (data.status !== "available") throw new Error("That recording isn't ready yet.");
  const exp = Math.floor(Date.now() / 1000) + LINK_TTL_S;
  const sig = signRecording(recordingId, exp, cfg.config.authToken);
  return { url: `/api/public/call-recording/${recordingId}?exp=${exp}&sig=${sig}` };
}
