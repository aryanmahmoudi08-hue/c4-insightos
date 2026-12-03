import { supabaseAdmin } from "@/integrations/supabase/client.server";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any };

/** An email as an exact, case-insensitive `ilike` pattern: `_` and `%` are
 *  wildcards there, and emails can contain `_`. */
export function exactIlike(email: string): string {
  return email.trim().replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * The client a payment belongs to, found by the buyer's email.
 *
 * A successful payment from someone who is already a lead in this workspace
 * (they applied, booked, or were added) makes them a client, built from that
 * lead. That is what links the sale to the closer's call report and credits
 * the reps. Someone who was never a lead is not invented into a client: the
 * payment stays unmatched for an admin to sort out.
 */
export async function clientForPayment(
  orgId: string,
  email: string | null | undefined,
  opts: { succeeded: boolean; offerName?: string | null },
  db: Db = supabaseAdmin as unknown as Db,
): Promise<{ clientId: string | null; created: boolean }> {
  const clean = email?.trim();
  if (!clean) return { clientId: null, created: false };
  const pattern = exactIlike(clean);

  const { data: client, error: clientError } = await db
    .from("clients")
    .select("id")
    .eq("org_id", orgId)
    .ilike("email", pattern)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (clientError) throw new Error(`Client lookup failed: ${clientError.message}`);
  if (client?.id) return { clientId: client.id, created: false };
  if (!opts.succeeded) return { clientId: null, created: false };

  const { data: lead, error: leadError } = await db
    .from("leads")
    .select("id, full_name, email, phone")
    .eq("org_id", orgId)
    .ilike("email", pattern)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (leadError) throw new Error(`Lead lookup failed: ${leadError.message}`);
  if (!lead?.id) return { clientId: null, created: false };

  // Already a client under a different email (e.g. typed by hand).
  const { data: linked } = await db
    .from("clients")
    .select("id")
    .eq("org_id", orgId)
    .eq("lead_id", lead.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (linked?.id) return { clientId: linked.id, created: false };

  const { data: created, error: insertError } = await db
    .from("clients")
    .insert({
      org_id: orgId,
      lead_id: lead.id,
      full_name: lead.full_name?.trim() || lead.email || clean,
      email: lead.email ?? clean,
      phone: lead.phone ?? null,
      offer_name: opts.offerName ?? null,
    })
    .select("id")
    .single();
  if (insertError) throw new Error(`Client create failed: ${insertError.message}`);
  return { clientId: created.id, created: true };
}
