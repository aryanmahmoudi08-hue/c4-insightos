/**
 * Who gets credit for verified cash.
 *
 * Verified cash is money the payments ledger shows actually arrived: paid
 * payments, plus partly refunded ones net of the refund. A fully refunded
 * payment doesn't count. Each payment is credited to a closer and a setter:
 *
 *   1. the closer/setter named on the payment (logged by hand, approved from
 *      a rep's submission, or assigned from the "Who sold this?" list)
 *   2. otherwise follow the lead: payment → client (matched by email) → lead
 *      → the lead's closed call (else latest call).
 *        closer: the name on that call's report, else the calendar it was
 *                booked on (Calendly host → a closer's calendar email/name)
 *        setter: the setter who owns the lead (their tracked link, or a claim
 *                they logged), else the call's setter, else the lead's
 *                assigned setter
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
};

/** How a payment's closer was found. */
export type CloserVia = "payment" | "report" | "calendar" | "none";
/** How a payment's setter was found. */
export type SetterVia = "payment" | "link" | "call" | "assigned" | "none";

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

export function creditPayments(input: {
  payments: CreditPayment[];
  clients: Array<{ id: string; lead_id: string | null }>;
  /** Calls for the payments' leads (any date — the deal may predate the range). */
  calls: CreditCall[];
  /** lead id → the lead's assigned setter (an auth user id). */
  leadSetter?: Record<string, string | null>;
  /** lead id → the setter who owns it through their link or a claim (a
   *  team member id). */
  leadOwner?: Record<string, string | null>;
  members: CreditMember[];
}): CreditResult {
  const { payments, clients, calls, members } = input;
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
  const leadOfClient = new Map(clients.map((c) => [c.id, c.lead_id]));
  const callById = new Map(calls.map((c) => [c.id, c]));
  const rank = (c: CreditCall) => `${c.closed ? 1 : 0}|${c.scheduled_for ?? ""}`;
  const dealCallOfLead = new Map<string, CreditCall>();
  for (const c of calls) {
    if (!c.lead_id) continue;
    const cur = dealCallOfLead.get(c.lead_id);
    if (!cur || rank(c) > rank(cur)) dealCallOfLead.set(c.lead_id, c);
  }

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
    setter: { payment: 0, link: 0, call: 0, assigned: 0, none: 0 },
  };
  for (const p of payments) {
    const amount = verifiedAmount(p);
    if (amount <= 0) continue;
    verifiedCents += amount;
    const lead = p.client_id ? leadOfClient.get(p.client_id) : null;
    const call =
      (p.call_id && callById.get(p.call_id)) || (lead ? dealCallOfLead.get(lead) : undefined);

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
      const owner = lead ? input.leadOwner?.[lead] : null;
      if (owner && memberById.has(owner)) return [memberById.get(owner), "link"];
      const callSetter = call?.setter_id ? memberByUser.get(call.setter_id) : undefined;
      if (callSetter) return [callSetter, "call"];
      const assignedUser = lead ? input.leadSetter?.[lead] : null;
      const assigned = assignedUser ? memberByUser.get(assignedUser) : undefined;
      return assigned ? [assigned, "assigned"] : [undefined, "none"];
    })();

    if (closer) credit(closer, "closerCents", amount);
    else unassigned.push(p.id);
    if (setter) credit(setter, "setterCents", amount);
    via.closer[closer ? closerVia : "none"] += 1;
    via.setter[setter ? setterVia : "none"] += 1;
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
