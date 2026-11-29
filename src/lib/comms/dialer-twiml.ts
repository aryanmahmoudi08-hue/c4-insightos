/**
 * TwiML for a call placed from a rep's browser through the TwiML App.
 *
 *   <Dial>      rings the lead from the workspace's Twilio number, records
 *               both sides from the moment the lead answers, and reports the
 *               lead leg's status and the recording back to this app.
 *   <Number url> plays the recording notice to the LEAD, after they answer
 *               and before the rep is connected — the part that makes
 *               recording lawful in all-party-consent states.
 *
 * answerOnBridge keeps the rep's browser hearing ringing (not silence) until
 * the lead actually picks up.
 */

export function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const DOC = '<?xml version="1.0" encoding="UTF-8"?>';

export const RECORDING_NOTICE = "This call may be recorded for quality and training purposes.";

export function dialLeadTwiml(input: {
  leadNumber: string;
  callerId: string;
  noticeUrl: string;
  statusUrl: string;
  recordingUrl: string;
  record: boolean;
}): string {
  const rec = input.record
    ? ` record="record-from-answer-dual" recordingStatusCallback="${xmlEscape(input.recordingUrl)}" recordingStatusCallbackEvent="completed absent"`
    : "";
  return (
    `${DOC}<Response><Dial callerId="${xmlEscape(input.callerId)}" answerOnBridge="true" timeout="30"${rec}>` +
    `<Number url="${xmlEscape(input.noticeUrl)}" statusCallback="${xmlEscape(input.statusUrl)}"` +
    ` statusCallbackMethod="POST" statusCallbackEvent="initiated ringing answered completed">` +
    `${xmlEscape(input.leadNumber)}</Number></Dial></Response>`
  );
}

export function noticeTwiml(text = RECORDING_NOTICE): string {
  return `${DOC}<Response><Say voice="Polly.Joanna">${xmlEscape(text)}</Say></Response>`;
}

/** Spoken to the rep when the call cannot be placed, then hang up. */
export function sayAndHangUpTwiml(text: string): string {
  return `${DOC}<Response><Say>${xmlEscape(text)}</Say><Hangup/></Response>`;
}

export function emptyTwiml(): string {
  return `${DOC}<Response></Response>`;
}

/** Twilio's CallStatus on a lead-leg status callback, as a crm_call_sessions status. */
export function sessionStatusFromTwilio(callStatus: string | null | undefined): string | null {
  switch (callStatus) {
    case "queued":
    case "initiated":
      return "initiated";
    case "ringing":
      return "ringing";
    case "in-progress":
    case "answered":
      return "answered";
    case "completed":
      return "completed";
    case "busy":
      return "busy";
    case "no-answer":
      return "no_answer";
    case "failed":
      return "failed";
    case "canceled":
      return "canceled";
    default:
      return null;
  }
}

/** Statuses a call cannot move on from. */
export const FINAL_CALL_STATUSES = new Set([
  "completed",
  "busy",
  "no_answer",
  "failed",
  "canceled",
]);
