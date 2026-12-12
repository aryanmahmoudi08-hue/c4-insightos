/**
 * What a rep is owed. One rule set for every page that shows a payout
 * (Home, the Closer page, the setter / dialer pages), so they never disagree.
 *
 *   rate      = the rep's own rate (Settings → Commissions → per rep), else
 *               their role's rate. Neither set → no payout figure at all;
 *               the app never assumes a rate.
 *   payout    = rate × the cash they're credited with.
 *   self-set  = a closer who set the call themselves (the call report's
 *               "Who set this call?" → "I set it myself") did the setter's
 *               job too, and no setter is paid on that deal. When the
 *               workspace's switch is on, the closer also earns the setter
 *               role's rate on that call's cash.
 */

export type RepKind = "closer" | "setter" | "dialer";

export type CommissionRates = {
  closerPct: number | null;
  setterPct: number | null;
  dialerPct: number | null;
  /** team_members.id → that rep's own rate, overriding their role's. */
  byMember?: Record<string, number>;
  /** Closers also earn the setter rate on calls they set themselves. */
  selfSetEarnsSetterRate?: boolean;
};

export function repKindOf(rosterRole: string | null | undefined): RepKind | null {
  if (rosterRole === "closer") return "closer";
  if (rosterRole === "dm_setter" || rosterRole === "setter") return "setter";
  if (rosterRole === "inbound_dialer") return "dialer";
  return null;
}

const valid = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function roleRate(kind: RepKind, rates: CommissionRates): number | null {
  const pct =
    kind === "closer" ? rates.closerPct : kind === "dialer" ? rates.dialerPct : rates.setterPct;
  return valid(pct) ? pct : null;
}

/** The rep's own rate if they have one, else their role's. */
export function repRate(
  kind: RepKind,
  rates: CommissionRates,
  memberId?: string | null,
): { pct: number | null; own: boolean } {
  const own = memberId ? rates.byMember?.[memberId] : undefined;
  if (valid(own)) return { pct: own, own: true };
  return { pct: roleRate(kind, rates), own: false };
}

export type Payout = {
  pct: number;
  /** True when the rate is the rep's own, not their role's. */
  ownRate: boolean;
  cashCents: number;
  cents: number;
  /** The setter share a closer earns on calls they set themselves. */
  selfSet: { pct: number; cashCents: number; cents: number } | null;
  totalCents: number;
};

export function payoutFor(input: {
  kind: RepKind;
  memberId?: string | null;
  rates: CommissionRates;
  cashCents: number;
  /** Of cashCents, the part from calls this closer set themselves. */
  selfSetCashCents?: number;
}): Payout | null {
  const { pct, own } = repRate(input.kind, input.rates, input.memberId);
  if (pct == null) return null;
  const cents = Math.round((input.cashCents * pct) / 100);
  const setterPct = roleRate("setter", input.rates);
  const selfSetCash = Math.max(0, input.selfSetCashCents ?? 0);
  const selfSet =
    input.kind === "closer" &&
    input.rates.selfSetEarnsSetterRate !== false &&
    setterPct != null &&
    selfSetCash > 0
      ? {
          pct: setterPct,
          cashCents: selfSetCash,
          cents: Math.round((selfSetCash * setterPct) / 100),
        }
      : null;
  return {
    pct,
    ownRate: own,
    cashCents: input.cashCents,
    cents,
    selfSet,
    totalCents: cents + (selfSet?.cents ?? 0),
  };
}

/**
 * Several closers at once (the Closer page with "All closers"): each one's
 * payout at their own rate, added up. Null when nobody has a rate.
 */
export function teamPayout(
  people: { memberId: string | null; cashCents: number; selfSetCashCents: number }[],
  kind: RepKind,
  rates: CommissionRates,
): { totalCents: number; selfSetCents: number; people: number } | null {
  let total = 0;
  let selfSet = 0;
  let counted = 0;
  for (const p of people) {
    const pay = payoutFor({ kind, rates, ...p });
    if (!pay) continue;
    total += pay.totalCents;
    selfSet += pay.selfSet?.cents ?? 0;
    counted += 1;
  }
  return counted ? { totalCents: total, selfSetCents: selfSet, people: counted } : null;
}
