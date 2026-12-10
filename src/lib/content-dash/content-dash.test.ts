import { describe, expect, it } from "vitest";
import { CHANNELS, shownChannels } from "./channels";
import { querySpan, windowsFor } from "./metrics";
import { getReport } from "./platforms";
import { buildCashBoard, channelOf, type AscendCall, type AscendLead } from "./sales-board";
import { sampleCashReport } from "./sample/cash";
import { sampleQueryFn } from "./sample/fakeWindsor";
import { extractRows, windsorQueryFn } from "./windsorClient";
import { checkWindsorKey, readEnabledChannels } from "../content-dash.server";

describe("windowsFor", () => {
  it("compares a range with the same number of days right before it", () => {
    expect(windowsFor("2026-12-04", "2026-12-10")).toEqual({
      days: 7,
      currentFrom: "2026-12-04",
      currentTo: "2026-12-10",
      previousFrom: "2026-11-27",
      previousTo: "2026-12-03",
      hasPrevious: true,
    });
    expect(querySpan(windowsFor("2026-12-04", "2026-12-10"))).toEqual({
      dateFrom: "2026-11-27",
      dateTo: "2026-12-10",
    });
  });

  it("handles one day (Today / Yesterday) and month boundaries", () => {
    const w = windowsFor("2026-12-01", "2026-12-01");
    expect(w).toMatchObject({ days: 1, previousFrom: "2026-11-30", previousTo: "2026-11-30" });
  });

  it("has no earlier period for All time, and only asks for the range itself", () => {
    const w = windowsFor("2000-01-01", "2026-12-10");
    expect(w.hasPrevious).toBe(false);
    expect(querySpan(w)).toEqual({ dateFrom: "2000-01-01", dateTo: "2026-12-10" });
  });

  it("accepts the dates either way round", () => {
    expect(windowsFor("2026-12-10", "2026-12-04").currentFrom).toBe("2026-12-04");
  });
});

describe("shownChannels", () => {
  it("shows every channel until the workspace picks", () => {
    expect(shownChannels(null).map((c) => c.id)).toEqual(CHANNELS.map((c) => c.id));
  });
  it("shows exactly the picked ones, in the fixed order, ignoring junk", () => {
    expect(shownChannels(["meta", "nope", "instagram"]).map((c) => c.id)).toEqual([
      "instagram",
      "meta",
    ]);
    expect(shownChannels([])).toEqual([]);
  });
  it("reads the stored pick from organization settings", () => {
    expect(readEnabledChannels({})).toBeNull();
    expect(readEnabledChannels(null)).toBeNull();
    expect(readEnabledChannels({ content_channels: { enabled: ["youtube", 3, "x"] } })).toEqual([
      "youtube",
    ]);
  });
});

const lead = (over: Partial<AscendLead>): AscendLead => ({
  id: "l1",
  email: null,
  source_platform: null,
  source_medium: null,
  source_content_tag: null,
  source_content_id: null,
  first_touch_content_id: null,
  application_data: null,
  application_partial: null,
  created_at: "2026-12-05T12:00:00Z",
  ...over,
});
const call = (over: Partial<AscendCall>): AscendCall => ({
  lead_id: "l1",
  lead_email: null,
  created_at: "2026-12-05T13:00:00Z",
  source_connector: "calendly",
  cancelled: false,
  closed: true,
  cash_collected_cents: 100_000,
  contract_value_cents: 300_000,
  original_currency: "USD",
  ...over,
});

describe("sales board", () => {
  it("names channels the way the rest of Ascend OS does, paid traffic source first", () => {
    expect(channelOf(lead({ source_platform: "IG" }))).toBe("Unknown / Unattributed");
    expect(channelOf(lead({ source_platform: "instagram" }))).toBe("Instagram");
    expect(channelOf(lead({ source_platform: "meta" }))).toBe("Meta Ads");
    expect(channelOf(lead({ source_platform: "instagram", traffic_category: "Meta Ads" }))).toBe(
      "Meta Ads",
    );
  });

  it("converts non-USD cash at its day's rate, and leaves out (and counts) cash with no rate", () => {
    const l1 = lead({ id: "l1", source_platform: "youtube" });
    const l2 = lead({ id: "l2", source_platform: "youtube" });
    const board = buildCashBoard({
      current: {
        leads: [l1, l2],
        calls: [
          call({ lead_id: "l1", original_currency: "CAD" }),
          call({ lead_id: "l2", original_currency: "EUR" }),
        ],
      },
      previous: { leads: [], calls: [] },
      knownLeads: [l1, l2],
      content: new Map(),
      fxRates: { "CAD|2026-12-05": { rate: 1.25 }, "EUR|2026-12-05": null },
    });
    const yt = board.byPlatform.find((r) => r.label === "YouTube")!;
    expect(yt.current.cashCents).toBe(80_000); // 1,000 CAD / 1.25
    expect(yt.current.revenueCents).toBe(240_000);
    expect(yt.current.closed).toBe(2); // the EUR close still counts as a close
    expect(yt.current.leads).toBe(2);
    expect(board.nonUsdExcluded).toBe(1);
  });

  it("credits a call with no lead id to the lead with that email", () => {
    const l = lead({ id: "l9", email: "Pat@X.com", source_platform: "tiktok" });
    const board = buildCashBoard({
      current: { leads: [], calls: [call({ lead_id: null, lead_email: "pat@x.com" })] },
      previous: { leads: [], calls: [] },
      knownLeads: [l],
      content: new Map(),
    });
    expect(board.byPlatform[0]).toMatchObject({ label: "TikTok" });
    expect(board.byPlatform[0].current.cashCents).toBe(100_000);
  });
});

describe("Windsor client", () => {
  it("reads rows from either response shape", () => {
    expect(extractRows([{ a: 1 }])).toEqual([{ a: 1 }]);
    expect(extractRows({ data: [{ a: 2 }] })).toEqual([{ a: 2 }]);
    expect(extractRows(null)).toEqual([]);
  });

  it("caches per workspace, and never repeats Windsor's error text (it echoes the key)", async () => {
    let hits = 0;
    const fake: typeof fetch = async (input) => {
      hits++;
      const url = new URL(String(input));
      if (url.searchParams.get("api_key") === "bad-key-0000000")
        return new Response(
          JSON.stringify({ error: "Please check the API key used: bad-key-0000000" }),
          { status: 400 },
        );
      return new Response(JSON.stringify({ data: [{ date: "2026-12-01", reach: 5 }] }), {
        status: 200,
      });
    };
    const a = windsorQueryFn("good-key-000000", "org-a", fake);
    const b = windsorQueryFn("good-key-000000", "org-b", fake);
    const opts = { dateFrom: "2026-12-01", dateTo: "2026-12-01" };
    await a("instagram", ["date", "reach"], opts);
    await a("instagram", ["date", "reach"], opts);
    expect(hits).toBe(1);
    await b("instagram", ["date", "reach"], opts);
    expect(hits).toBe(2);

    const bad = windsorQueryFn("bad-key-0000000", "org-c", fake);
    const err = await bad("instagram", ["date"], opts).catch((e: Error) => e);
    expect(String(err)).toMatch(/Windsor\.ai answered 400/);
    expect(String(err)).not.toContain("bad-key");

    const check = await checkWindsorKey("bad-key-0000000", fake).catch((e: Error) => e);
    expect(String(check)).toMatch(/didn't accept that API key/);
    expect(String(check)).not.toContain("bad-key");
  });

  it("lists the data sources a good key can see", async () => {
    const fake: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          data: [
            { datasource: "instagram", account_name: "a" },
            { datasource: "facebook", account_name: "b" },
            { datasource: "instagram", account_name: "c" },
          ],
        }),
        { status: 200 },
      );
    expect(await checkWindsorKey("good-key-000000", fake)).toEqual({
      sources: ["facebook", "instagram"],
    });
  });
});

describe("mock data runs through the real loaders", () => {
  const today = new Date().toISOString().slice(0, 10);
  const weekAgo = new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10);

  it.each(CHANNELS.map((c) => c.id))(
    "%s has numbers for the last 7 days and for today",
    async (id) => {
      const week = await getReport(id, windowsFor(weekAgo, today), sampleQueryFn, {
        sample: true,
        refresh: false,
      });
      expect(week.status).toBe("ok");
      expect(week.summary.views.current).toBeGreaterThan(0);
      const day = await getReport(id, windowsFor(today, today), sampleQueryFn, {
        sample: true,
        refresh: false,
      });
      expect(day.status).toBe("ok");
    },
  );

  it("builds a sales board for a range", () => {
    const r = sampleCashReport(windowsFor(weekAgo, today));
    expect(r.sample).toBe(true);
    expect(r.totals.current.leads).toBeGreaterThan(0);
    expect(r.byPlatform.some((p) => p.label === "Meta Ads")).toBe(true);
  });
});
