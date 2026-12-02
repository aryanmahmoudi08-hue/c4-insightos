/**
 * Which cards a workspace shows, and where a card that isn't tracked yet
 * sends you to connect it.
 *
 * Cards are identified by their label (slugged), per page — every KPI tile
 * in the app renders through MetricCard with a label, so this needs no
 * hand-maintained registry of several hundred cards. Hiding is stored on
 * the workspace (organizations.settings.layout), so it applies to the whole
 * team, not one browser.
 *
 *   hiddenCards        page path → card keys hidden on that page
 *   hiddenEverywhere   card keys hidden on every page
 *   hiddenBands        page path → section (band) titles hidden on that page
 *   hiddenIntegrations integrations the business doesn't use: every card
 *                      fed by one is hidden ("we don't run Meta ads")
 *   cardOrder          page path → card key → position, set by dragging a
 *                      card onto another in Customize. Applied as CSS
 *                      `order`, so it works in any grid without each page
 *                      knowing about it; a card only moves within its own
 *                      section.
 *   charts             charts added to pages in Customize (custom-charts.ts)
 */
import { parseCharts, type CustomChart } from "@/lib/custom-charts";

export type CardLayout = {
  hiddenCards: Record<string, string[]>;
  hiddenEverywhere: string[];
  hiddenBands: Record<string, string[]>;
  hiddenIntegrations: string[];
  cardOrder: Record<string, Record<string, number>>;
  /** Charts admins added to pages (custom-charts.ts). */
  charts: CustomChart[];
};

export const EMPTY_LAYOUT: CardLayout = {
  hiddenCards: {},
  hiddenEverywhere: [],
  hiddenBands: {},
  hiddenIntegrations: [],
  cardOrder: {},
  charts: [],
};

/** "Cash Collected (30D)" → "cash-collected-30d". */
export function cardKey(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** A page's key: its path without a trailing slash or query. */
export function pageKey(pathname: string): string {
  return pathname.replace(/\/+$/, "") || "/";
}

/** The integrations a card can be fed by, and how to recognise it by its
 *  label. Only metrics whose missing data really is a missing connection
 *  are listed; a card that is "not tracked" for another reason (a field
 *  the schema doesn't have) gets no Connect button rather than a wrong one. */
export const CARD_SOURCES: Array<{ integration: string; label: string; match: RegExp }> = [
  {
    integration: "meta",
    label: "Meta Ads",
    match: /\b(ad|ads|roas|cpl|cpc|cpm|ctr|spend|impressions|cost per)\b/i,
  },
  {
    integration: "wistia",
    label: "Wistia",
    match: /\b(vsl|play rate|plays|engagement rate|unique viewers)\b/i,
  },
  { integration: "webinarjam", label: "WebinarJam", match: /\bwebinar/i },
  { integration: "typeform", label: "Typeform", match: /\b(application|applications|applied)\b/i },
  {
    integration: "calendly",
    label: "Calendly",
    match: /\b(booked|bookings|on calendar|show rate|no-shows?)\b/i,
  },
  {
    integration: "twilio",
    label: "Twilio",
    match: /\b(dials|dial attempts|connect rate|talk time)\b/i,
  },
  { integration: "sendblue", label: "Sendblue", match: /\b(sms|texts?|blast)\b/i },
  {
    integration: "payments",
    label: "a payment processor",
    match: /\b(cash collected|payments?|refunds?|failed payment|collected)\b/i,
  },
];

/** The integration a card's data comes from, or null if unknown. */
export function cardSource(label: string): { integration: string; label: string } | null {
  const hit = CARD_SOURCES.find((s) => s.match.test(label));
  return hit ? { integration: hit.integration, label: hit.label } : null;
}

const UNAVAILABLE = /^(not tracked|not connected|unavailable|no data)\.?$/i;

/** A card value that is an absence phrase, not a figure. */
export function isUnavailableValue(value: unknown): boolean {
  return typeof value === "string" && UNAVAILABLE.test(value.trim());
}

export function isCardHidden(layout: CardLayout, page: string, label: string): boolean {
  const key = cardKey(label);
  if (layout.hiddenEverywhere.includes(key)) return true;
  if ((layout.hiddenCards[pageKey(page)] ?? []).includes(key)) return true;
  const src = cardSource(label);
  return !!src && layout.hiddenIntegrations.includes(src.integration);
}

export function isBandHidden(layout: CardLayout, page: string, title: string): boolean {
  return (layout.hiddenBands[pageKey(page)] ?? []).includes(cardKey(title));
}

const toggle = (list: string[], v: string) =>
  list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

export function toggleCard(
  layout: CardLayout,
  page: string,
  label: string,
  scope: "page" | "everywhere",
): CardLayout {
  const key = cardKey(label);
  if (scope === "everywhere") {
    // Showing it again everywhere also clears any page-level hide.
    const hiding = !layout.hiddenEverywhere.includes(key);
    const hiddenCards = hiding
      ? layout.hiddenCards
      : Object.fromEntries(
          Object.entries(layout.hiddenCards).map(([p, ks]) => [p, ks.filter((k) => k !== key)]),
        );
    return { ...layout, hiddenEverywhere: toggle(layout.hiddenEverywhere, key), hiddenCards };
  }
  const p = pageKey(page);
  return {
    ...layout,
    hiddenCards: { ...layout.hiddenCards, [p]: toggle(layout.hiddenCards[p] ?? [], key) },
  };
}

export function toggleBand(layout: CardLayout, page: string, title: string): CardLayout {
  const p = pageKey(page);
  return {
    ...layout,
    hiddenBands: {
      ...layout.hiddenBands,
      [p]: toggle(layout.hiddenBands[p] ?? [], cardKey(title)),
    },
  };
}

export function toggleIntegration(layout: CardLayout, integration: string): CardLayout {
  return { ...layout, hiddenIntegrations: toggle(layout.hiddenIntegrations, integration) };
}

/** Where a card sits on a page, or null when the page's order doesn't
 *  mention it (it keeps its place in the page's own markup). */
export function cardPosition(layout: CardLayout, page: string, label: string): number | null {
  const pos = layout.cardOrder[pageKey(page)]?.[cardKey(label)];
  return typeof pos === "number" ? pos : null;
}

/** `keys` moved so `moving` sits where `target` was. Unknown keys leave the
 *  list as it is. */
export function moveKey(keys: string[], moving: string, target: string): string[] {
  const from = keys.indexOf(moving);
  const to = keys.indexOf(target);
  if (from < 0 || to < 0 || from === to) return keys;
  const next = keys.filter((k) => k !== moving);
  next.splice(to, 0, moving);
  return next;
}

/** Saves one section's cards in this order (positions 1..n). Other
 *  sections on the page keep theirs. */
export function setSectionOrder(layout: CardLayout, page: string, keys: string[]): CardLayout {
  const p = pageKey(page);
  const current = { ...(layout.cardOrder[p] ?? {}) };
  keys.forEach((k, i) => {
    current[k] = i + 1;
  });
  return { ...layout, cardOrder: { ...layout.cardOrder, [p]: current } };
}

/** Back to the page's built-in order. */
export function resetPageOrder(layout: CardLayout, page: string): CardLayout {
  const { [pageKey(page)]: _dropped, ...rest } = layout.cardOrder;
  return { ...layout, cardOrder: rest };
}

/** Tolerant read of whatever is stored. */
export function parseLayout(raw: unknown): CardLayout {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const list = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  const map = (v: unknown) =>
    Object.fromEntries(
      Object.entries(v && typeof v === "object" ? (v as Record<string, unknown>) : {}).map(
        ([k, x]) => [k, list(x)],
      ),
    );
  return {
    hiddenCards: map(o.hiddenCards),
    hiddenEverywhere: list(o.hiddenEverywhere),
    hiddenBands: map(o.hiddenBands),
    hiddenIntegrations: list(o.hiddenIntegrations),
    cardOrder: Object.fromEntries(
      Object.entries(
        o.cardOrder && typeof o.cardOrder === "object"
          ? (o.cardOrder as Record<string, unknown>)
          : {},
      ).map(([p, m]) => [
        p,
        Object.fromEntries(
          Object.entries(m && typeof m === "object" ? (m as Record<string, unknown>) : {}).filter(
            (e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1]),
          ),
        ),
      ]),
    ),
    charts: parseCharts(o.charts),
  };
}

/** Adds a chart, or replaces the one with the same id. */
export function saveChart(layout: CardLayout, chart: CustomChart): CardLayout {
  const exists = layout.charts.some((c) => c.id === chart.id);
  return {
    ...layout,
    charts: exists
      ? layout.charts.map((c) => (c.id === chart.id ? chart : c))
      : [...layout.charts, chart],
  };
}

export function removeChart(layout: CardLayout, id: string): CardLayout {
  return { ...layout, charts: layout.charts.filter((c) => c.id !== id) };
}
