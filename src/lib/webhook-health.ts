/** One connection's webhook record, as `webhook_health(org)` returns it. */
export type WebhookHealthRow = {
  connector_id: string;
  last_received_at: string | null;
  last_rejected_at: string | null;
  last_rejected_status: number | null;
  last_rejected_reason: string | null;
  rejected_count: number | string | null;
};

export type WebhookHealthLine = {
  tone: "ok" | "warn" | "idle";
  text: string;
  /** What to do about a refusal, when we can tell. */
  hint?: string;
};

const MINUTE = 60_000;

/** "just now", "5 min ago", "3 h ago", "4 days ago". */
export function ago(iso: string, now: Date): string {
  const ms = Math.max(0, now.getTime() - new Date(iso).getTime());
  if (ms < MINUTE) return "just now";
  const min = Math.floor(ms / MINUTE);
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.floor(h / 24)} days ago`;
}

/**
 * The line a connection card shows about its webhook. A refusal only counts
 * as the current state while nothing has been accepted since — once a later
 * event lands, the old problem is history.
 */
export function webhookHealthLine(
  row: WebhookHealthRow | undefined,
  providerName: string,
  now: Date = new Date(),
): WebhookHealthLine {
  const received = row?.last_received_at ?? null;
  const rejected = row?.last_rejected_at ?? null;
  if (rejected && (!received || new Date(rejected) > new Date(received))) {
    const status = row?.last_rejected_status ?? 0;
    const reason = row?.last_rejected_reason || `HTTP ${status}`;
    return {
      tone: "warn",
      text: `Last attempt from ${providerName} was refused ${ago(rejected, now)}: ${reason}`,
      hint:
        status === 401
          ? `The secret saved here doesn't match the one in ${providerName}. Copy it again from ${providerName} and reconnect.`
          : status === 404
            ? `${providerName} is sending to a connection that isn't active. Reconnect it here.`
            : status >= 500
              ? "Something went wrong on our side handling it."
              : undefined,
    };
  }
  if (received) return { tone: "ok", text: `Last received ${ago(received, now)}` };
  return { tone: "idle", text: `Nothing received from ${providerName} yet` };
}
