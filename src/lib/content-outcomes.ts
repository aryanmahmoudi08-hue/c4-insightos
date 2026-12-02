/**
 * Closes and cash per content piece, from the chain the app actually
 * records: a lead arrives through a post's tracked link (leads.
 * source_content_id, set by attribution.server.ts from the UTM content tag)
 * → that lead's closed calls → their cash collected.
 *
 * This replaces content_metrics.closes / .cash_collected_cents, which nothing
 * ever writes.
 */
export type ContentOutcome = { leads: number; closes: number; cashCents: number };

export function contentOutcomes(
  leads: Array<{ id: string; source_content_id: string | null }>,
  closedCalls: Array<{ lead_id: string | null; cashUsdCents: number }>,
): Record<string, ContentOutcome> {
  const contentOfLead = new Map<string, string>();
  const out: Record<string, ContentOutcome> = {};
  for (const l of leads) {
    if (!l.source_content_id) continue;
    contentOfLead.set(l.id, l.source_content_id);
    (out[l.source_content_id] ??= { leads: 0, closes: 0, cashCents: 0 }).leads += 1;
  }
  for (const c of closedCalls) {
    const content = c.lead_id ? contentOfLead.get(c.lead_id) : undefined;
    if (!content) continue;
    const o = out[content];
    o.closes += 1;
    o.cashCents += c.cashUsdCents;
  }
  return out;
}
