/**
 * Which sales call a payment belongs to.
 *
 * No processor webhook carries a call id, so `payments.call_id` is almost
 * always empty. Payments do carry their client, and a client carries the
 * lead it came from — the same buyer → lead → call path the Discord sale
 * announcement uses (payment-events.server.ts). A payment goes to its lead's
 * closed call in the given set (the most recent one if there are several),
 * else that lead's most recent call; an explicit call_id always wins.
 */
export type LinkCall = {
  id: string;
  lead_id: string | null;
  closed: boolean | null;
  scheduled_for: string | null;
};

export function linkPaymentsToCalls<P extends { call_id: string | null; client_id: string | null }>(
  calls: LinkCall[],
  clients: Array<{ id: string; lead_id: string | null }>,
  payments: P[],
): Array<P & { call_id: string | null }> {
  const callIds = new Set(calls.map((c) => c.id));
  const leadOfClient = new Map(clients.map((c) => [c.id, c.lead_id]));
  const callForLead = new Map<string, LinkCall>();
  const rank = (c: LinkCall) => `${c.closed ? 1 : 0}|${c.scheduled_for ?? ""}`;
  for (const c of calls) {
    if (!c.lead_id) continue;
    const cur = callForLead.get(c.lead_id);
    if (!cur || rank(c) > rank(cur)) callForLead.set(c.lead_id, c);
  }
  return payments.map((p) => {
    if (p.call_id && callIds.has(p.call_id)) return p;
    const lead = p.client_id ? leadOfClient.get(p.client_id) : null;
    const call = lead ? callForLead.get(lead) : undefined;
    return { ...p, call_id: call?.id ?? null };
  });
}
