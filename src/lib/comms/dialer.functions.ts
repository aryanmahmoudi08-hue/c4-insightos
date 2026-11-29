import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const Org = z.object({ orgId: z.string().uuid() });

/** Whether calling works in this workspace, and if not, what is missing. */
export const getDialerStatusFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.parse(d))
  .handler(async ({ data, context }) => {
    const { memberRoles, dialerStatus } = await import("./dialer.server");
    if (!(await memberRoles(data.orgId, context.userId))) throw new Error("Forbidden");
    return dialerStatus(data.orgId);
  });

/** A short-lived Twilio token for this rep's browser. Outbound only. */
export const getVoiceTokenFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.parse(d))
  .handler(async ({ data, context }) => {
    const { voiceToken } = await import("./dialer.server");
    return voiceToken(data.orgId, context.userId);
  });

/** Open a call session for a lead; the browser then connects with its id. */
export const startDialerCallFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.extend({ leadId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { startDialerCall } = await import("./dialer.server");
    return startDialerCall(data.orgId, context.userId, data.leadId);
  });

export const CALL_DISPOSITIONS = [
  "Connected — booked",
  "Connected — follow up",
  "Connected — not interested",
  "Left voicemail",
  "No answer",
  "Wrong number",
] as const;

export const saveCallDispositionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    Org.extend({
      sessionId: z.string().uuid(),
      disposition: z.enum(CALL_DISPOSITIONS),
      notes: z.string().trim().max(2000).nullable(),
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { saveCallDisposition } = await import("./dialer.server");
    await saveCallDisposition(
      data.orgId,
      context.userId,
      data.sessionId,
      data.disposition,
      data.notes || null,
    );
    return { ok: true };
  });

/** A short-lived link that plays one call recording (the audio itself is
 *  behind Twilio auth, so it is streamed through this app). */
export const getRecordingLinkFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => Org.extend({ recordingId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { recordingLink } = await import("./recordings.server");
    return recordingLink(data.orgId, context.userId, data.recordingId);
  });
