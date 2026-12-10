import { isoDay } from "../metrics";

/** Deterministic PRNG so sample numbers stay put between reloads. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const HISTORY_DAYS = 185;

/** Dates from HISTORY_DAYS ago up to today, oldest first (so "Today" has numbers in demo mode). */
export function historyDays(): string[] {
  const out: string[] = [];
  const now = new Date();
  for (let i = HISTORY_DAYS - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    d.setUTCDate(d.getUTCDate() - i);
    out.push(isoDay(d));
  }
  return out;
}

export function daysBetween(a: string, b: string): number {
  return Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86400000);
}

/** Growth curve: 1.0 at the start of history, `end` at yesterday. */
export function trend(index: number, total: number, end: number): number {
  return 1 + (end - 1) * (index / Math.max(total - 1, 1));
}

export function pick<T>(r: () => number, items: T[]): T {
  return items[Math.floor(r() * items.length) % items.length];
}

export function int(n: number): number {
  return Math.max(0, Math.round(n));
}

/** Offline placeholder thumbnail (no network). */
export function thumb(label: string, color: string): string {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='96' height='96'><rect width='96' height='96' fill='#1b1d22'/><rect x='0' y='0' width='96' height='4' fill='${color}'/><text x='48' y='54' font-family='sans-serif' font-size='13' font-weight='600' fill='${color}' text-anchor='middle'>${label}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export const CAPTIONS = [
  "How I closed $40k in one week with zero ads",
  "The 3 questions every sales call needs",
  "Why your offer isn't selling (it's not the price)",
  "Client win: 0 to 12 booked calls in 14 days",
  "Stop posting tips. Post proof.",
  "My exact DM script for warm leads",
  "What a $10k/month coaching business actually looks like",
  "The hook formula behind our best reel",
  "Behind the scenes of a launch week",
  "Q&A: pricing your first high-ticket offer",
  "The mistake that cost me 6 months",
  "How we qualify leads before the call",
  "Day in the life running a coaching team",
  "3 signs you're ready to hire a setter",
  "The follow-up message that books 30% of no-shows",
  "Why most webinars flop in the first 5 minutes",
  "Our content calendar, fully explained",
  "Objection: 'I need to think about it' — what to say",
  "From burnout to booked out: a client story",
  "One offer, one avatar, one channel",
];
