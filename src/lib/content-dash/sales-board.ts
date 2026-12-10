/**
 * Leads and cash per channel, format, placement and post — the same counting
 * rules as Ascend OS's top-sources report (c4-insightos
 * src/lib/source-leaderboard.ts), extended with a format dimension:
 *
 *   leads         leads created in the window
 *   applications  of those, the ones with a submitted application
 *   booked        Calendly calls created in the window whose lead is known
 *   closed/cash   closer-logged outcomes on calls created in the window
 *
 * A lead's channel is its first-touch utm_source; its post is the content
 * piece its utm_content matched (else the raw tag); its format is that
 * piece's format. Nothing is guessed: a lead with no utm_source is
 * "Unknown / Unattributed", a lead with no post is "Not tied to a post".
 * Non-USD cash is converted at the payment date's rate (Ascend OS's FX
 * table); when no rate exists the call is counted and left out, never guessed.
 */
import { normalizeAcquisitionSource } from "../acquisition-source";
import { formatLabel as ascendFormatLabel } from "../platform-format";
import { usdCentsForRow, type HistoricalFxRateMap } from "../currency";
import type { CashMetrics, CashRow } from "./types";

const formatLabel = (raw: string | null | undefined) =>
  raw ? ascendFormatLabel(raw) : "Unidentified format";

export const UNATTRIBUTED = "Unknown / Unattributed";
export const NO_POST = "Not tied to a post";

export interface AscendLead {
  id: string;
  email: string | null;
  source_platform: string | null;
  source_medium: string | null;
  source_content_tag: string | null;
  source_content_id: string | null;
  first_touch_content_id: string | null;
  application_data: unknown;
  application_partial: boolean | null;
  created_at: string;
  traffic_source_id?: string | null;
  /** traffic_sources.category of the lead's traffic source, filled in by the loader. */
  traffic_category?: string | null;
}

export interface AscendCall {
  lead_id: string | null;
  lead_email: string | null;
  created_at: string;
  source_connector: string | null;
  cancelled: boolean | null;
  showed?: boolean | null;
  offer_made?: boolean | null;
  closed: boolean | null;
  cash_collected_cents: number | null;
  contract_value_cents: number | null;
  original_currency: string | null;
}

export interface AscendContent {
  id: string;
  title: string | null;
  /** content_pieces.platform enum — read as the FORMAT (reel, carousel, …). */
  platform: string | null;
  source_platform: string | null;
}

/** A lead's acquisition source from its utm_source, exactly as the rest of Ascend OS names it. */
export const sourceName = (utmSource: string | null | undefined): string =>
  normalizeAcquisitionSource(null, utmSource);

const norm = (v: string | null | undefined) =>
  String(v ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, " ");

export const emptyMetrics = (): CashMetrics => ({
  leads: 0,
  applications: 0,
  booked: 0,
  showed: 0,
  offers: 0,
  closed: 0,
  cashCents: 0,
  revenueCents: 0,
});

/** The two traffic-source categories Ascend OS's command center counts as paid ads. */
export const PAID_CATEGORIES = ["Meta Ads", "Google"];

/**
 * A lead's channel. A lead whose traffic source is a paid category (the rule
 * Ascend OS's Paid Ad Performance cards use) is credited to that ad platform;
 * otherwise its utm_source decides.
 */
export function channelOf(l: AscendLead): string {
  if (l.traffic_category && PAID_CATEGORIES.includes(l.traffic_category)) return l.traffic_category;
  return sourceName(l.source_platform);
}

const hasApplication = (data: unknown) =>
  !!data && typeof data === "object" && Object.keys(data as object).length > 0;

export interface WindowData {
  leads: AscendLead[];
  calls: AscendCall[];
}

export interface BoardInput {
  current: WindowData;
  previous: WindowData;
  /** Every lead any call points at (may predate both windows). */
  knownLeads: AscendLead[];
  content: Map<string, AscendContent>;
  /** USD rates per (currency, day), from getHistoricalFxRate. */
  fxRates?: HistoricalFxRateMap;
}

export function buildCashBoard(input: BoardInput) {
  type Acc = {
    key: string;
    label: string;
    platform: string | null;
    current: CashMetrics;
    previous: CashMetrics;
  };
  const maps = {
    platform: new Map<string, Acc>(),
    format: new Map<string, Acc>(),
    placement: new Map<string, Acc>(),
    content: new Map<string, Acc>(),
  };
  const totals: Acc = {
    key: "total",
    label: "Total",
    platform: null,
    current: emptyMetrics(),
    previous: emptyMetrics(),
  };
  const unattributed: Acc = {
    key: "unattributed",
    label: UNATTRIBUTED,
    platform: null,
    current: emptyMetrics(),
    previous: emptyMetrics(),
  };
  let nonUsd = 0;

  const get = (m: Map<string, Acc>, key: string, label: string, platform: string | null) => {
    let row = m.get(key);
    if (!row) {
      row = { key, label, platform, current: emptyMetrics(), previous: emptyMetrics() };
      m.set(key, row);
    }
    return row;
  };

  const rowsFor = (l: AscendLead | null): Acc[] => {
    if (!l) return [unattributed, totals];
    const name = channelOf(l);
    if (name === UNATTRIBUTED) {
      // Still credit a tagged post even when the source is missing.
      const rows: Acc[] = [unattributed, totals];
      const c = contentRow(l, name);
      if (c) rows.push(c);
      return rows;
    }
    const rows: Acc[] = [get(maps.platform, name, name, name), totals];
    const cid = l.source_content_id ?? l.first_touch_content_id ?? null;
    const piece = cid ? input.content.get(cid) : undefined;
    const fmt = piece ? formatLabel(piece.platform) : NO_POST;
    rows.push(get(maps.format, `${name}|${fmt}`, fmt, name));
    const medium = norm(l.source_medium);
    if (medium) rows.push(get(maps.placement, `${name}|${medium}`, medium, name));
    const c = contentRow(l, name);
    if (c) rows.push(c);
    return rows;
  };

  function contentRow(l: AscendLead, name: string): Acc | null {
    const cid = l.source_content_id ?? l.first_touch_content_id ?? null;
    const tag = (l.source_content_tag ?? "").trim();
    if (cid) {
      const piece = input.content.get(cid);
      return get(
        maps.content,
        cid,
        piece?.title?.trim() || "Untitled post",
        name === UNATTRIBUTED ? null : name,
      );
    }
    if (tag)
      return get(
        maps.content,
        `tag:${tag.toLowerCase()}`,
        `${tag} (tag, no post logged)`,
        name === UNATTRIBUTED ? null : name,
      );
    return null;
  }

  const leadById = new Map(input.knownLeads.map((l) => [l.id, l]));
  const leadByEmail = new Map<string, AscendLead>();
  for (const l of [...input.knownLeads].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    if (l.email) leadByEmail.set(l.email.trim().toLowerCase(), l);
  }
  const leadOfCall = (c: AscendCall) =>
    (c.lead_id ? leadById.get(c.lead_id) : undefined) ??
    (c.lead_email ? leadByEmail.get(c.lead_email.trim().toLowerCase()) : undefined) ??
    null;

  for (const period of ["current", "previous"] as const) {
    const w = input[period];
    for (const l of w.leads) {
      for (const r of rowsFor(l)) {
        r[period].leads += 1;
        if (!l.application_partial && hasApplication(l.application_data))
          r[period].applications += 1;
      }
    }
    for (const c of w.calls) {
      if (c.cancelled) continue;
      const rows = rowsFor(leadOfCall(c));
      for (const r of rows) {
        if (c.source_connector === "calendly") r[period].booked += 1;
        if (c.showed) r[period].showed += 1;
        if (c.offer_made || c.closed) r[period].offers += 1;
      }
      const day = c.created_at.slice(0, 10);
      const rates = input.fxRates ?? {};
      const cash = usdCentsForRow(c.cash_collected_cents, c.original_currency, day, rates);
      const contract = usdCentsForRow(c.contract_value_cents, c.original_currency, day, rates);
      if (cash.excluded || contract.excluded) {
        if (period === "current") nonUsd += 1;
        if (c.closed) for (const r of rows) r[period].closed += 1;
        continue;
      }
      const revenue = c.closed ? contract.usd || cash.usd : 0;
      for (const r of rows) {
        if (c.closed) r[period].closed += 1;
        r[period].cashCents += cash.usd;
        r[period].revenueCents += revenue;
      }
    }
  }

  const byCash = (a: CashRow, b: CashRow) =>
    b.current.cashCents - a.current.cashCents ||
    b.current.leads - a.current.leads ||
    a.label.localeCompare(b.label);
  const active = (r: CashRow) =>
    r.current.leads +
      r.current.booked +
      r.current.closed +
      r.previous.leads +
      r.previous.booked +
      r.previous.closed >
    0;

  return {
    totals: totals as CashRow,
    unattributed: unattributed as CashRow,
    byPlatform: Array.from(maps.platform.values()).filter(active).sort(byCash),
    byFormat: Array.from(maps.format.values()).filter(active).sort(byCash),
    byPlacement: Array.from(maps.placement.values()).filter(active).sort(byCash),
    byContent: Array.from(maps.content.values())
      .filter((r) => r.current.leads + r.current.booked + r.current.closed > 0)
      .sort(byCash)
      .slice(0, 20),
    nonUsdExcluded: nonUsd,
  };
}
