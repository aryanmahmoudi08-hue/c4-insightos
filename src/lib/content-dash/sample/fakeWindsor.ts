/**
 * SAMPLE MODE ONLY. An in-memory stand-in for the Windsor API, so `?demo=1` runs the exact same
 * platform code as live data. Delete the lib/sample folder (and its import in lib/platforms/index.ts)
 * to remove sample mode.
 */
import { QueryFn, WindsorRow } from "../windsorClient";
import { isoDay } from "../metrics";
import { instagramTables } from "./instagram";
import { tiktokTables } from "./tiktok";
import { youtubeTables } from "./youtube";
import { linkedinTables } from "./linkedin";
import { metaTables } from "./meta";

export interface FakeTable {
  fields: string[];
  rows: WindsorRow[];
}

let built: { day: string; tables: Record<string, FakeTable[]> } | null = null;

function tables(): Record<string, FakeTable[]> {
  const today = isoDay(new Date());
  if (!built || built.day !== today) {
    built = {
      day: today,
      tables: {
        instagram: instagramTables(),
        tiktok_organic: tiktokTables(),
        youtube: youtubeTables(),
        linkedin_organic: linkedinTables(),
        facebook: metaTables(),
      },
    };
  }
  return built.tables;
}

export const sampleQueryFn: QueryFn = async (connector, fields, options = {}) => {
  const wanted = fields.filter((f) => f !== "date");
  const table = (tables()[connector] ?? []).find((t) => wanted.every((f) => t.fields.includes(f)));
  if (!table) return [];

  let from = options.dateFrom;
  let to = options.dateTo;
  const preset = options.datePreset?.match(/^last_(\d+)d$/);
  if (preset) {
    const end = new Date();
    const start = new Date();
    start.setUTCDate(start.getUTCDate() - Number(preset[1]));
    from = isoDay(start);
    to = isoDay(end);
  }

  return table.rows
    .filter((r) => {
      const d = typeof r.date === "string" ? r.date.slice(0, 10) : null;
      if (!d) return true;
      return (!from || d >= from) && (!to || d <= to);
    })
    .map((r) => Object.fromEntries(fields.map((f) => [f, r[f] ?? null])));
};
