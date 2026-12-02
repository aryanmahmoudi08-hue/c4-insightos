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
 */

export type CardLayout = {
  hiddenCards: Record<string, string[]>;
  hiddenEverywhere: string[];
  hiddenBands: Record<string, string[]>;
  hiddenIntegrations: string[];
};

export const EMPTY_LAYOUT: CardLayout = {
  hiddenCards: {},
  hiddenEverywhere: [],
  hiddenBands: {},
  hiddenIntegrations: [],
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
  };
}
