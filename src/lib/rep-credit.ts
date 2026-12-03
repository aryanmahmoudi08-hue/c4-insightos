/**
 * Who gets credit for verified cash.
 *
 * Verified cash is money the payments ledger shows actually arrived: paid
 * payments, plus partly refunded ones net of the refund. A fully refunded
 * payment doesn't count. Each payment is credited to a closer and a setter:
 *
 *   1. the closer/setter named on the payment (logged by hand, approved from
 *      a rep's submission, or assigned from the "Who sold this?" list)
 *   2. otherwise follow the email: payment → client (matched by email) → the
 *      deal's call — a call on the client's lead or with the client's email,
 *      the closed one first, else the latest.
 *        closer: the name on that call's report, else the calendar it was
 *                booked on (Calendly host → a closer's calendar email/name)
 *        setter: who the closer said set the call ("Who set this call?"),
 *                else the setter who owns the lead (their tracked link or a
 *                claim). If the closer said the lead booked themselves, that
 *                is where it stops; otherwise the call's setter, else the
 *                lead's assigned setter
 *   3. otherwise nobody — the payment goes on the "Who sold this?" list
 *
 * Installments keep crediting the deal's original reps, so a rep's verified
 * cash grows as their clients pay. Reported cash (what closers put on their
 * call reports) is compared beside it, never added to it.
 */

export type CreditMember = {
  id: string;
  name: string;
  role: string;
  user_id: string | null;
  /** The email on their booking calendar, when it isn't their login. */
  calendar_email?: string | null;
};

export type CreditPayment = {
  id: string;
  amount_cents: number;
  status: string;
  client_id: string | null;
  call_id: string | null;
  closer_member_id: string | null;
  setter_member_id: string | null;
  /** Refunded so far, for a partly refunded payment. */
  refunded_cents?: number;
};

export type CreditCall = {
  id: string;
  lead_id: string | null;
  closed: boolean | null;
  scheduled_for: string | null;
  closer_name: string | null;
  setter_id: string | null;
  /** The calendar it was booked on (Calendly host). */
  host_email?: string | null;
  host_name?: string | null;
  /** The closer's answer to "Who set this call?". */
  setter_member_id?: string | null;
  self_booked?: boolean | null;
  lead_email?: string | null;
};

/** How a payment's closer was found. */
export type CloserVia = "payment" | "report" | "calendar" | "none";
/** How a payment's setter was found. */
export type SetterVia = "payment" | "report" | "link" | "call" | "assigned" | "none";

export type RepCredit = {
  memberId: string;
  name: string;
  role: string;
  /** Verified cash credited to them as the closer. */
  closerCents: number;
  /** Verified cash credited to them as the setter. */
  setterCents: number;
  payments: number;
};

export type CreditResult = {
  byMember: Record<string, RepCredit>;
  /** Payments with no closer we could find. */
  unassigned: string[];
  /** Total verified cash in the set, credited or not. */
  verifiedCents: number;
  /** How many credited payments each route accounted for. */
  via: { closer: Record<CloserVia, number>; setter: Record<SetterVia, number> };
};

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/** What a payment contributes to verified cash. */
export function verifiedAmount(
  p: Pick<CreditPayment, "amount_cents" | "status" | "refunded_cents">,
) {
  if (p.status === "paid") return p.amount_cents;
  if (p.status === "partial") return Math.max(0, p.amount_cents - (p.refunded_cents ?? 0));
  return 0;
}

export type CreditInput = {
  clients: Array<{ id: string; lead_id: string | null; email?: string | null }>;
  /** Calls for the payments' leads (any date — the deal may predate the range). */
  calls: CreditCall[];
  /** lead id → the lead's assigned setter (an auth user id). */
  leadSetter?: Record<string, string | null>;
  /** lead id → the setter who owns it through their link or a claim (a
   *  team member id). */
  leadOwner?: Record<string, string | null>;
  members: CreditMember[];
};

export type PaymentReps = {
  /** The deal's call the credit was read from, if any. */
  call: CreditCall | undefined;
  closer: CreditMember | undefined;
  closerVia: CloserVia;
  setter: CreditMember | undefined;
  setterVia: SetterVia;
};

/**
 * The closer and setter for one payment, by the rules at the top of this
 * file. Built once over the data, then asked per payment — used for verified
 * cash and for who a payment's Discord message names, so the two never
 * disagree.
 */
export function repResolver(
  input: CreditInput,
): (
  p: Pick<CreditPayment, "client_id" | "call_id" | "closer_member_id" | "setter_member_id">,
) => PaymentReps {
  const { clients, calls, members } = input;
  const memberById = new Map(members.map((m) => [m.id, m]));
  const closerByName = new Map(
    members.filter((m) => m.role === "closer").map((m) => [norm(m.name), m]),
  );
  const closerByEmail = new Map(
    members
      .filter((m) => m.role === "closer" && m.calendar_email)
      .map((m) => [norm(m.calendar_email), m]),
  );
  const memberByUser = new Map(
    members.filter((m) => m.user_id).map((m) => [m.user_id as string, m]),
  );
  const clientById = new Map(clients.map((c) => [c.id, c]));
  const callById = new Map(calls.map((c) => [c.id, c]));
  const rank = (c: CreditCall) => `${c.closed ? 1 : 0}|${c.scheduled_for ?? ""}`;
  const best = (map: Map<string, CreditCall>, key: string, c: CreditCall) => {
    const cur = map.get(key);
    if (!cur || rank(c) > rank(cur)) map.set(key, c);
  };
  // A call report may name the lead, or only carry their email.
  const dealCallOfLead = new Map<string, CreditCall>();
  const dealCallOfEmail = new Map<string, CreditCall>();
  for (const c of calls) {
    if (c.lead_id) best(dealCallOfLead, c.lead_id, c);
    if (c.lead_email) best(dealCallOfEmail, norm(c.lead_email), c);
  }

  return (p) => {
    const client = p.client_id ? clientById.get(p.client_id) : undefined;
    const lead = client?.lead_id ?? null;
    const byLead = lead ? dealCallOfLead.get(lead) : undefined;
    const byEmail = client?.email ? dealCallOfEmail.get(norm(client.email)) : undefined;
    const call =
      (p.call_id && callById.get(p.call_id)) ||
      (byLead && byEmail ? (rank(byEmail) > rank(byLead) ? byEmail : byLead) : byLead || byEmail);

    const [closer, closerVia] = ((): [CreditMember | undefined, CloserVia] => {
      if (p.closer_member_id) return [memberById.get(p.closer_member_id), "payment"];
      const reported = call?.closer_name ? closerByName.get(norm(call.closer_name)) : undefined;
      if (reported) return [reported, "report"];
      const host =
        (call?.host_email && closerByEmail.get(norm(call.host_email))) ||
        (call?.host_name && closerByName.get(norm(call.host_name))) ||
        undefined;
      return host ? [host, "calendar"] : [undefined, "none"];
    })();

    const [setter, setterVia] = ((): [CreditMember | undefined, SetterVia] => {
      if (p.setter_member_id) return [memberById.get(p.setter_member_id), "payment"];
      if (call?.setter_member_id && memberById.has(call.setter_member_id))
        return [memberById.get(call.setter_member_id), "report"];
      const owner = lead ? input.leadOwner?.[lead] : null;
      if (owner && memberById.has(owner)) return [memberById.get(owner), "link"];
      if (call?.self_booked) return [undefined, "none"];
      const callSetter = call?.setter_id ? memberByUser.get(call.setter_id) : undefined;
      if (callSetter) return [callSetter, "call"];
      const assignedUser = lead ? input.leadSetter?.[lead] : null;
      const assigned = assignedUser ? memberByUser.get(assignedUser) : undefined;
      return assigned ? [assigned, "assigned"] : [undefined, "none"];
    })();

    return {
      call: call || undefined,
      closer,
      closerVia: closer ? closerVia : "none",
      setter,
      setterVia: setter ? setterVia : "none",
    };
  };
}

export function creditPayments(input: CreditInput & { payments: CreditPayment[] }): CreditResult {
  const repsFor = repResolver(input);
  const byMember: Record<string, RepCredit> = {};
  const credit = (m: CreditMember | undefined, field: "closerCents" | "setterCents", v: number) => {
    if (!m) return;
    const row = (byMember[m.id] ??= {
      memberId: m.id,
      name: m.name,
      role: m.role,
      closerCents: 0,
      setterCents: 0,
      payments: 0,
    });
    row[field] += v;
    row.payments += 1;
  };

  const unassigned: string[] = [];
  let verifiedCents = 0;
  const via: CreditResult["via"] = {
    closer: { payment: 0, report: 0, calendar: 0, none: 0 },
    setter: { payment: 0, report: 0, link: 0, call: 0, assigned: 0, none: 0 },
  };
  for (const p of input.payments) {
    const amount = verifiedAmount(p);
    if (amount <= 0) continue;
    verifiedCents += amount;
    const { closer, closerVia, setter, setterVia } = repsFor(p);
    if (closer) credit(closer, "closerCents", amount);
    else unassigned.push(p.id);
    if (setter) credit(setter, "setterCents", amount);
    via.closer[closerVia] += 1;
    via.setter[setterVia] += 1;
  }
  return { byMember, unassigned, verifiedCents, via };
}

export type ReportedVsVerified = {
  memberId: string | null;
  name: string;
  reportedCents: number;
  verifiedCents: number;
  /** Reported but not (yet) in the ledger. Negative when more landed than
   *  was reported — a rep who under-reports. */
  gapCents: number;
};

/**
 * Each closer's reported cash (call reports, by closer name) beside their
 * verified cash. A reported name with no roster row still gets a row, so a
 * gap can't hide behind a typo.
 */
export function reportedVsVerified(
  reportedByName: Record<string, number>,
  credit: CreditResult,
  members: CreditMember[],
): ReportedVsVerified[] {
  const rows = new Map<string, ReportedVsVerified>();
  for (const m of members.filter((x) => x.role === "closer")) {
    rows.set(norm(m.name), {
      memberId: m.id,
      name: m.name,
      reportedCents: 0,
      verifiedCents: credit.byMember[m.id]?.closerCents ?? 0,
      gapCents: 0,
    });
  }
  for (const [name, cents] of Object.entries(reportedByName)) {
    const key = norm(name);
    if (!key) continue;
    const row = rows.get(key) ?? {
      memberId: null,
      name: name.trim(),
      reportedCents: 0,
      verifiedCents: 0,
      gapCents: 0,
    };
    row.reportedCents += cents;
    rows.set(key, row);
  }
  return [...rows.values()]
    .map((r) => ({ ...r, gapCents: r.reportedCents - r.verifiedCents }))
    .filter((r) => r.reportedCents !== 0 || r.verifiedCents !== 0)
    .sort((a, b) => Math.abs(b.gapCents) - Math.abs(a.gapCents) || a.name.localeCompare(b.name));
}
