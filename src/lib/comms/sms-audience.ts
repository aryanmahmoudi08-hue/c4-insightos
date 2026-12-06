/**
 * Who a blast goes to, from the lead filters a manager picked — and who it
 * leaves out and why. Pure, so the rules are tested directly; the database
 * reads live in sms-blasts.server.ts.
 */
import { toE164 } from "./phone";

export const LEAD_STATUSES = [
  "dm_received",
  "qualified",
  "pre_call_assets_sent",
  "call_booked",
  "showed",
  "closed",
  "disqualified",
  "follow_up",
  "no_show",
  "ghosted",
] as const;

export const LEAD_STATUS_LABELS: Record<(typeof LEAD_STATUSES)[number], string> = {
  dm_received: "New / DM received",
  qualified: "Qualified",
  pre_call_assets_sent: "Pre-call assets sent",
  call_booked: "Call booked",
  showed: "Showed",
  closed: "Closed",
  disqualified: "Disqualified",
  follow_up: "Follow up",
  no_show: "No-show",
  ghosted: "Ghosted",
};

export type Audience = {
  /** Who the list is drawn from. Leads unless it says clients. */
  kind?: "leads" | "clients";
  /** Leads: only full applications with no call booked. */
  appliedNotBooked?: boolean;
  /** Clients: their status (active, completed...) and offer. */
  clientStatuses?: string[];
  offers?: string[];
  statuses?: string[];
  crmStageIds?: string[];
  sources?: string[];
  /** Local calendar dates (business timezone), inclusive. */
  createdFrom?: string | null;
  createdTo?: string | null;
};

/** One person who might get the text. id is their lead (a client with no
 *  lead behind them has none; the text still goes, outside the Inbox). */
export type AudienceLead = { id: string | null; full_name: string | null; phone: string | null };

/** A full application, the same rule the applied-not-booked alert and
 *  automation use: answers present and not marked partial. */
export function isFullApplication(data: unknown, partial: boolean | null | undefined): boolean {
  return !partial && !!data && typeof data === "object" && Object.keys(data as object).length > 0;
}

export type SkipReason = "no phone" | "invalid number" | "opted out" | "duplicate number";

export type AudienceResult = {
  sendable: Array<{ leadId: string | null; phone: string; fullName: string | null }>;
  skipped: Array<{
    leadId: string | null;
    phone: string | null;
    fullName: string | null;
    reason: SkipReason;
  }>;
};

/** Leads → who gets the text. One message per number, even if two leads share it. */
export function buildAudience(
  leads: AudienceLead[],
  optedOut: ReadonlySet<string>,
): AudienceResult {
  const out: AudienceResult = { sendable: [], skipped: [] };
  const seen = new Set<string>();
  for (const l of leads) {
    const base = { leadId: l.id, fullName: l.full_name };
    if (!l.phone?.trim()) {
      out.skipped.push({ ...base, phone: null, reason: "no phone" });
      continue;
    }
    const phone = toE164(l.phone);
    if (!phone) {
      out.skipped.push({ ...base, phone: l.phone, reason: "invalid number" });
      continue;
    }
    if (optedOut.has(phone)) {
      out.skipped.push({ ...base, phone, reason: "opted out" });
      continue;
    }
    if (seen.has(phone)) {
      out.skipped.push({ ...base, phone, reason: "duplicate number" });
      continue;
    }
    seen.add(phone);
    out.sendable.push({ ...base, phone });
  }
  return out;
}

/** Rough finish time for a queue under the pacing caps, in sending days. */
export function estimateSendingDays(count: number, perDay: number): number {
  return count <= 0 ? 0 : Math.ceil(count / Math.max(1, perDay));
}
