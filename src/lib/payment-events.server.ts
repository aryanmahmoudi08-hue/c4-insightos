/**
 * Announce a payment a processor just reported — collected or failed — on
 * the event bus and to its Discord channels.
 *
 * Every payment handler (Commas, formerly Fanbasis; Whop, Stripe, PayPal, Wise) wrote
 * a payment.failed row to the event log but only ever dispatched
 * payment.collected, so a failure could never reach a subscription and
 * #payments-failed could only be fed from Zapier. Both now go out through
 * here.
 *
 * Built from the payment row the handler just saved, not from each
 * provider's payload, so every processor reads the same way and the failure
 * reason is whatever that handler already recorded.
 *
 * What the message can say about the buyer comes from AscendOS's own data,
 * never guessed from a provider field:
 *   - the lead, matched by email
 *   - the client, when the handler matched one: offer and payment-plan
 *     progress from their payment schedule ("2/5 paid")
 *   - how many successful payments this buyer made before this one, which
 *     is what tells a failed plan installment from a failed first purchase
 *
 * Fired once per payment through the same ledger as every other event, so a
 * Discord 429 is retried rather than lost.
 */
import { paymentProgress, type ScheduleItemRow } from "./mentee-payments";
import { db, fireOnce, leadSummary } from "./notify.server";
import { escapeLike } from "./sql-like";
import { repResolver, type CreditCall, type CreditMember } from "./rep-credit";

type PaymentRow = {
  id: string;
  status: string;
  processor: string | null;
  source_connector: string | null;
  amount_cents: number;
  currency: string;
  original_amount_cents: number | null;
  original_currency: string | null;
  failure_reason: string | null;
  client_id: string | null;
  collected_at: string;
  /** Set when the payment was logged by hand (team_members ids). */
  closer_member_id: string | null;
  setter_member_id: string | null;
  /** What the processor says was bought, and how (Whop sends these). */
  product_name: string | null;
  payment_type: string | null;
  payment_method: string | null;
  // Processors with no lead behind them (Stan through Zapier) send the
  // buyer's name and phone with the payment, so the message can still say
  // who paid.
  raw: {
    email?: string | null;
    name?: string | null;
    phone?: string | null;
    product?: string | null;
  } | null;
};

export async function announcePayment(orgId: string, paymentId: string | null | undefined) {
  if (!paymentId) return;
  try {
    const { data: p } = await db
      .from("payments")
      .select(
        "id, status, processor, source_connector, amount_cents, currency, original_amount_cents, original_currency, failure_reason, client_id, collected_at, closer_member_id, setter_member_id, product_name, payment_type, payment_method, raw",
      )
      .eq("org_id", orgId)
      .eq("id", paymentId)
      .maybeSingle();
    const payment = p as PaymentRow | null;
    if (!payment) return;

    const succeeded = payment.status === "paid";
    const email = payment.raw?.email?.trim() || null;

    const [lead, client, schedule, prior] = await Promise.all([
      email ? leadSummary(orgId, { email }) : Promise.resolve(null),
      payment.client_id
        ? db
            .from("clients")
            .select("full_name, email, offer_name, payment_plan")
            .eq("org_id", orgId)
            .eq("id", payment.client_id)
            .maybeSingle()
            .then((r: { data: unknown }) => r.data)
        : Promise.resolve(null),
      payment.client_id
        ? db
            .from("payment_schedule_items")
            .select("id, client_id, due_date, amount_cents, status")
            .eq("org_id", orgId)
            .eq("client_id", payment.client_id)
            .then((r: { data: unknown }) => (r.data ?? []) as ScheduleItemRow[])
        : Promise.resolve([] as ScheduleItemRow[]),
      priorSuccessfulPayments(orgId, payment, email),
    ]);
    const attempt = succeeded ? null : await failedAttemptNumber(orgId, payment, email);
    const c = client as {
      full_name: string | null;
      offer_name: string | null;
      payment_plan: boolean | null;
    } | null;
    const progress = schedule.length ? paymentProgress(schedule) : null;
    // Who sold it and what the deal is worth: the buyer's most recent call
    // with a closer on it (the post-call report), and the setter on it.
    // A hand-logged payment names its own closer and setter; those win.
    const sale = await saleFor(orgId, lead?.email ?? email);
    const logged = await loggedReps(orgId, payment);
    const closer =
      logged.closer ?? (sale?.closerName ? { name: sale.closerName, userId: null } : null);
    const setter =
      logged.setter ?? (sale?.setterName ? { name: sale.setterName, userId: sale.setterId } : null);
    // Tag the closer and setter on the deal in Discord when their roster
    // entry has a Discord user; otherwise the message names them.
    const mentions = new Set<string>();
    const closerTag = closer ? await repTag(orgId, closer, mentions) : null;
    const setterTag = setter ? await repTag(orgId, setter, mentions) : null;
    const buyer = {
      full_name: payment.raw?.name?.trim() || null,
      phone: payment.raw?.phone?.trim() || null,
      email,
    };
    // The product the processor says was bought wins. Without one: the
    // client's offer, else match the amount to an offer's price or plan.
    const product =
      payment.product_name ??
      c?.offer_name ??
      (await offerByAmount(orgId, payment.amount_cents)) ??
      (payment.raw as { product?: string | null } | null)?.product ??
      null;

    await fireOnce(
      orgId,
      succeeded ? "payment.collected" : "payment.failed",
      `payment:${payment.id}`,
      { type: "payment", id: payment.id },
      {
        payment_id: payment.id,
        // As charged, in the buyer's currency; amount_usd_cents is the
        // canonical figure the dashboards sum.
        amount_cents: payment.original_amount_cents ?? payment.amount_cents,
        currency: payment.original_currency ?? payment.currency,
        amount_usd_cents: payment.amount_cents,
        // "other" is a placeholder for a processor without its own handler
        // (Stan); its real name is in source_connector.
        processor:
          (payment.processor && payment.processor !== "other"
            ? payment.processor
            : payment.source_connector) ?? payment.processor,
        failure_reason: succeeded ? null : payment.failure_reason,
        // Paid in full or an installment, and how (card, Klarna, Affirm...).
        payment_type: payment.payment_type,
        payment_method: payment.payment_method,
        email,
        lead_id: lead?.id ?? null,
        lead: lead
          ? {
              ...lead,
              full_name: lead.full_name ?? c?.full_name ?? buyer.full_name,
              phone: lead.phone ?? buyer.phone,
            }
          : buyer.full_name || buyer.phone
            ? { ...buyer, full_name: buyer.full_name ?? c?.full_name ?? null }
            : null,
        client_id: payment.client_id,
        client_name: c?.full_name ?? null,
        offer_name: c?.offer_name ?? product,
        product,
        failed_attempt_number: attempt,
        payment_plan: c?.payment_plan ?? null,
        plan_progress: progress?.label ?? null,
        prior_successful_payments: prior,
        closer_name: closer?.name ?? null,
        setter_name: setter?.name ?? null,
        closer_tag: closerTag || null,
        setter_tag: setterTag || null,
        mention_user_ids: [...mentions],
        // Revenue: the deal value the closer logged, else the offer's price.
        revenue_cents: sale?.contractValueCents || (await offerPriceByName(orgId, product)) || null,
        collected_to_date_cents: succeeded ? await collectedToDate(orgId, payment, email) : null,
        collected_at: payment.collected_at,
        // Kept for anyone already reading the old JSON shape.
        source: payment.source_connector,
      },
    );
  } catch (err) {
    console.error("announcePayment:", err);
  }
}

/** The closer and setter recorded on the payment itself, from the roster. */
async function loggedReps(orgId: string, payment: PaymentRow) {
  const ids = [payment.closer_member_id, payment.setter_member_id].filter((x): x is string => !!x);
  if (!ids.length) return { closer: null, setter: null };
  const { data } = await db
    .from("team_members")
    .select("id, name, user_id")
    .eq("org_id", orgId)
    .in("id", ids);
  const rows = (data ?? []) as { id: string; name: string; user_id: string | null }[];
  const pick = (id: string | null) => {
    const r = id ? rows.find((x) => x.id === id) : undefined;
    return r ? { name: r.name, userId: r.user_id } : null;
  };
  return { closer: pick(payment.closer_member_id), setter: pick(payment.setter_member_id) };
}

/**
 * Who sold to this buyer, and the deal's value — by the same rules verified
 * cash uses (rep-credit.ts), so a payment's message names the reps it is
 * credited to: the deal's call (closed first, else latest), its reported
 * closer (else the calendar it was booked on), and the setter the closer
 * named ("Who set this call?"), else the lead's owner — and nobody when the
 * closer said the lead booked themselves.
 */
export async function saleFor(orgId: string, email: string | null) {
  if (!email) return null;
  const pattern = escapeLike(email.trim());
  const { data: leadRow } = await db
    .from("leads")
    .select("id, dm_setter_member_id, assigned_setter_id")
    .eq("org_id", orgId)
    .ilike("email", pattern)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const lead = leadRow as {
    id: string;
    dm_setter_member_id: string | null;
    assigned_setter_id: string | null;
  } | null;

  const CALL_COLS =
    "id, lead_id, lead_email, closed, scheduled_for, closer_name, setter_id, setter_member_id, self_booked, host_email, host_name, contract_value_cents";
  const [byEmail, byLead, members] = await Promise.all([
    db.from("calls").select(CALL_COLS).eq("org_id", orgId).ilike("lead_email", pattern),
    lead
      ? db.from("calls").select(CALL_COLS).eq("org_id", orgId).eq("lead_id", lead.id)
      : Promise.resolve({ data: [] }),
    db.from("team_members").select("id, name, role, user_id, calendar_email").eq("org_id", orgId),
  ]);
  type SaleCall = CreditCall & { contract_value_cents: number | null };
  const calls = [
    ...new Map(
      [...((byEmail.data ?? []) as SaleCall[]), ...((byLead.data ?? []) as SaleCall[])].map((c) => [
        c.id,
        c,
      ]),
    ).values(),
  ];
  if (!calls.length) return null;

  const reps = repResolver({
    clients: [{ id: "buyer", lead_id: lead?.id ?? null, email }],
    calls,
    leadOwner: lead ? { [lead.id]: lead.dm_setter_member_id } : {},
    leadSetter: lead ? { [lead.id]: lead.assigned_setter_id } : {},
    members: (members.data ?? []) as CreditMember[],
  })({ client_id: "buyer", call_id: null, closer_member_id: null, setter_member_id: null });
  const call = reps.call as SaleCall | undefined;

  // A setter with a login but no roster row is still named, from their profile.
  let setterName = reps.setter?.name ?? null;
  let setterId = reps.setter?.user_id ?? null;
  if (!reps.setter && !call?.self_booked) {
    const user = call?.setter_id ?? lead?.assigned_setter_id ?? null;
    if (user) {
      const { data: prof } = await db
        .from("profiles")
        .select("display_name")
        .eq("id", user)
        .maybeSingle();
      setterName = (prof?.display_name as string | undefined) ?? null;
      setterId = setterName ? user : null;
    }
  }

  return {
    closerName: reps.closer?.name ?? call?.closer_name ?? null,
    setterId,
    setterName,
    contractValueCents: Number(call?.contract_value_cents) || 0,
  };
}

/** "<@123>" for a rep whose roster entry has a Discord user (added to
 *  `mentions` so the message is allowed to ping them), else their name. */
export async function repTag(
  orgId: string,
  ref: { userId?: string | null; name?: string | null },
  mentions: Set<string>,
): Promise<string> {
  const name = ref.name?.trim() || "";
  const { data } = await db
    .from("team_members")
    .select("name, user_id, discord_user_id, active")
    .eq("org_id", orgId);
  const rows = (
    (data ?? []) as Array<{
      name: string | null;
      user_id: string | null;
      discord_user_id: string | null;
      active: boolean | null;
    }>
  ).filter((m) => m.active !== false);
  const m =
    (ref.userId ? rows.find((r) => r.user_id === ref.userId) : undefined) ??
    (name ? rows.find((r) => r.name?.trim().toLowerCase() === name.toLowerCase()) : undefined);
  const id = m?.discord_user_id?.trim();
  if (id && /^\d+$/.test(id)) {
    mentions.add(id);
    return `<@${id}>`;
  }
  return m?.name ?? name;
}

/** An active offer's price by its name (the product on the payment). */
async function offerPriceByName(orgId: string, name: string | null): Promise<number | null> {
  if (!name) return null;
  const { data } = await db
    .from("offers")
    .select("price_cents")
    .eq("org_id", orgId)
    .eq("name", name)
    .limit(1)
    .maybeSingle();
  return (data?.price_cents as number | undefined) ?? null;
}

/** Everything this buyer has paid, this payment included (USD cents). */
async function collectedToDate(
  orgId: string,
  payment: PaymentRow,
  email: string | null,
): Promise<number | null> {
  let q = db
    .from("payments")
    .select("amount_cents")
    .eq("org_id", orgId)
    .eq("status", "paid")
    .lte("collected_at", payment.collected_at);
  if (payment.client_id) q = q.eq("client_id", payment.client_id);
  else if (email) q = q.ilike("raw->>email", escapeLike(email));
  else return null;
  const { data, error } = await q;
  if (error) return null;
  return ((data ?? []) as Array<{ amount_cents: number }>).reduce(
    (t, r) => t + (Number(r.amount_cents) || 0),
    0,
  );
}

/** The active offer whose price equals this amount (USD cents). Null when
 *  none or several different offers match. */
export async function offerByAmount(orgId: string, cents: number): Promise<string | null> {
  if (!cents) return null;
  const { data } = await db
    .from("offers")
    .select("name, price_cents")
    .eq("org_id", orgId)
    .eq("is_active", true)
    .eq("price_cents", cents);
  const names = new Set(((data ?? []) as Array<{ name: string }>).map((o) => o.name));
  return names.size === 1 ? [...names][0] : null;
}

/** Which failed attempt this is: this failure plus the buyer's failures
 *  since their last successful payment, from AscendOS's own payment rows.
 *  Null when the buyer cannot be identified. */
async function failedAttemptNumber(
  orgId: string,
  payment: PaymentRow,
  email: string | null,
): Promise<number | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const byBuyer = (q: any) =>
    payment.client_id
      ? q.eq("client_id", payment.client_id)
      : q.ilike("raw->>email", escapeLike(email ?? ""));
  if (!payment.client_id && !email) return null;
  const { data: lastPaid } = await byBuyer(
    db
      .from("payments")
      .select("collected_at")
      .eq("org_id", orgId)
      .eq("status", "paid")
      .lt("collected_at", payment.collected_at),
  )
    .order("collected_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  let q = byBuyer(
    db
      .from("payments")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .neq("status", "paid")
      .neq("id", payment.id)
      .lte("collected_at", payment.collected_at),
  );
  if (lastPaid?.collected_at) q = q.gt("collected_at", lastPaid.collected_at);
  const { count, error } = await q;
  return error ? null : (count ?? 0) + 1;
}

/** Successful payments from the same buyer before this one — by client when
 *  the handler matched one, otherwise by the email the processor sent. */
async function priorSuccessfulPayments(
  orgId: string,
  payment: PaymentRow,
  email: string | null,
): Promise<number | null> {
  let q = db
    .from("payments")
    .select("id", { count: "exact", head: true })
    .eq("org_id", orgId)
    .eq("status", "paid")
    .neq("id", payment.id)
    .lt("collected_at", payment.collected_at);
  if (payment.client_id) q = q.eq("client_id", payment.client_id);
  else if (email) q = q.ilike("raw->>email", escapeLike(email));
  else return null;
  const { count, error } = await q;
  return error ? null : (count ?? 0);
}
