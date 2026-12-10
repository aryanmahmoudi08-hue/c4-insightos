/**
 * Sample Ascend OS leads and calls for demo mode, fed through the same
 * counting code as live data (lib/ascend/board.ts). Invented numbers; shown
 * only with ?demo=1 and no Ascend OS key configured.
 */
import { CashReport } from "../types";
import { Windows } from "../metrics";
import { AscendCall, AscendContent, AscendLead, buildCashBoard } from "../sales-board";
import { CAPTIONS, historyDays, pick, rng } from "./util";

interface ChannelMix {
  utm: string;
  leadsPerDay: number;
  formats: { format: string; weight: number }[];
  mediums: string[];
  /** Share of this channel's leads whose link named a post. */
  tagged: number;
  closeBoost: number;
}

const MIX: ChannelMix[] = [
  {
    utm: "instagram",
    leadsPerDay: 2.6,
    formats: [
      { format: "reel", weight: 6 },
      { format: "carousel", weight: 2 },
      { format: "story_sequence", weight: 3 },
    ],
    mediums: ["bio", "story", "dm", "reel"],
    tagged: 0.55,
    closeBoost: 1,
  },
  {
    utm: "tiktok",
    leadsPerDay: 1.4,
    formats: [{ format: "tiktok", weight: 1 }],
    mediums: ["bio", "dm"],
    tagged: 0.35,
    closeBoost: 0.6,
  },
  {
    utm: "youtube",
    leadsPerDay: 0.9,
    formats: [
      { format: "youtube", weight: 3 },
      { format: "youtube_short", weight: 2 },
    ],
    mediums: ["description", "pinned_comment"],
    tagged: 0.7,
    closeBoost: 1.9,
  },
  {
    utm: "meta",
    leadsPerDay: 2.1,
    formats: [{ format: "ad_creative", weight: 1 }],
    mediums: ["paid_social", "reels_ad", "story_ad"],
    tagged: 0.8,
    closeBoost: 0.75,
  },
  {
    utm: "linkedin",
    leadsPerDay: 0.35,
    formats: [{ format: "post", weight: 1 }],
    mediums: ["post", "dm"],
    tagged: 0.5,
    closeBoost: 1.4,
  },
];

function weighted<T extends { weight: number }>(r: () => number, items: T[]): T {
  const total = items.reduce((s, i) => s + i.weight, 0);
  let x = r() * total;
  for (const i of items) {
    x -= i.weight;
    if (x <= 0) return i;
  }
  return items[items.length - 1];
}

export function sampleCashReport(w: Windows): CashReport {
  const r = rng(4242);
  const days = historyDays();
  const content = new Map<string, AscendContent>();
  const pieces: Record<string, AscendContent[]> = {};
  for (const m of MIX) {
    pieces[m.utm] = [];
    for (const f of m.formats) {
      for (let i = 0; i < 6; i++) {
        const piece: AscendContent = {
          id: `cp_${m.utm}_${f.format}_${i}`,
          title: CAPTIONS[(i * 3 + f.format.length) % CAPTIONS.length],
          platform: f.format,
          source_platform: m.utm,
        };
        content.set(piece.id, piece);
        pieces[m.utm].push(piece);
      }
    }
  }

  const leads: AscendLead[] = [];
  const calls: AscendCall[] = [];
  let n = 0;
  days.forEach((day, dayIndex) => {
    const sources: (ChannelMix | null)[] = [];
    for (const m of MIX) {
      const count = Math.floor(m.leadsPerDay * (0.5 + r()) + r());
      for (let i = 0; i < count; i++) sources.push(m);
    }
    const unknown = Math.floor(2.2 * (0.5 + r()));
    for (let i = 0; i < unknown; i++) sources.push(null);

    for (const m of sources) {
      n += 1;
      const id = `lead_${n}`;
      const createdAt = `${day}T${String(8 + Math.floor(r() * 12)).padStart(2, "0")}:00:00Z`;
      let piece: AscendContent | null = null;
      let tag: string | null = null;
      if (m && r() < m.tagged) {
        const fmt = weighted(r, m.formats).format;
        const options = pieces[m.utm].filter((p) => p.platform === fmt);
        if (r() < 0.85) piece = pick(r, options);
        else tag = `${fmt}-${day.slice(5).replace("-", "")}`;
      }
      const partial = r() < 0.18;
      leads.push({
        id,
        email: `lead${n}@example.com`,
        source_platform: m ? m.utm : null,
        source_medium: m ? pick(r, m.mediums) : null,
        source_content_tag: piece ? `tag-${piece.id}` : tag,
        source_content_id: piece ? piece.id : null,
        first_touch_content_id: null,
        application_data: { goal: "x" },
        application_partial: partial,
        created_at: createdAt,
      });
      if (partial || r() > 0.42) continue;
      const showed = r() < 0.72;
      calls.push({
        lead_id: id,
        lead_email: null,
        created_at: createdAt,
        source_connector: "calendly",
        cancelled: r() < 0.08,
        showed,
        offer_made: showed && r() < 0.6,
        closed: false,
        cash_collected_cents: 0,
        contract_value_cents: 0,
        original_currency: "USD",
      });
      const closeChance = showed ? (0.17 / 0.72) * (m ? m.closeBoost : 0.8) : 0;
      if (r() < closeChance) {
        const contract = [3000, 4500, 6000, 8000][Math.floor(r() * 4)] * 100;
        const cash = r() < 0.55 ? contract : Math.round(contract * (0.3 + r() * 0.3));
        const closeDay = days[Math.min(dayIndex + 1 + Math.floor(r() * 5), days.length - 1)];
        calls.push({
          lead_id: id,
          lead_email: null,
          created_at: `${closeDay}T17:00:00Z`,
          source_connector: "closer",
          cancelled: false,
          closed: true,
          cash_collected_cents: cash,
          contract_value_cents: contract,
          original_currency: "USD",
        });
      }
    }
  });
  const inWin = (iso: string, a: string, b: string) =>
    iso.slice(0, 10) >= a && iso.slice(0, 10) <= b;
  const board = buildCashBoard({
    current: {
      leads: leads.filter((l) => inWin(l.created_at, w.currentFrom, w.currentTo)),
      calls: calls.filter((c) => inWin(c.created_at, w.currentFrom, w.currentTo)),
    },
    previous: {
      leads: leads.filter((l) => inWin(l.created_at, w.previousFrom, w.previousTo)),
      calls: calls.filter((c) => inWin(c.created_at, w.previousFrom, w.previousTo)),
    },
    knownLeads: leads,
    content,
  });
  return {
    status: "ok",
    sample: true,
    ...board,
    fetchedAt: new Date().toISOString(),
  };
}
