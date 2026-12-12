/**
 * Best periods, against a real migrated database through the caller's own
 * RLS-scoped client: months are totalled the hub's way, failed and refunded
 * payments don't count as cash, a non-USD call is converted, and another
 * workspace's money never shows up.
 *
 * Only runs when the throwaway test database is on this machine.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  adminClient,
  createTestWorkspace,
  teardownTestWorkspace,
  type TestWorkspace,
} from "./helpers";
import { getPeriodBoard } from "../period-leaderboard.server";
import { rankPeriods } from "../period-leaderboard";

const testUrl = process.env.TEST_SUPABASE_URL ?? "";
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(testUrl);

describe.skipIf(!isLocal)("best periods board", () => {
  const admin = adminClient();
  let ws: TestWorkspace;
  let other: TestWorkspace;

  async function pay(orgId: string, cents: number, at: string, status = "paid") {
    const { error } = await admin.from("payments").insert({
      org_id: orgId,
      amount_cents: cents,
      currency: "USD",
      original_amount_cents: cents,
      original_currency: "USD",
      fx_rate: 1,
      fx_source: "identity",
      status,
      collected_at: at,
      processor: "zelle",
    } as never);
    if (error) throw new Error(`seed payment: ${error.message}`);
  }

  beforeAll(async () => {
    ws = await createTestWorkspace(admin, "best-periods");
    other = await createTestWorkspace(admin, "best-periods-other");

    await pay(ws.orgId, 10_000_000, "2026-01-15T15:00:00Z");
    await pay(ws.orgId, 9_999_999, "2026-01-20T15:00:00Z", "failed");
    await pay(ws.orgId, 5_000_000, "2026-02-10T15:00:00Z", "refunded");
    await pay(ws.orgId, 8_000_000, "2026-03-10T15:00:00Z");
    await pay(ws.orgId, 1_000_000, "2026-03-11T15:00:00Z", "partial");
    await pay(other.orgId, 99_000_000, "2026-02-10T15:00:00Z");

    const { error } = await admin.from("calls").insert([
      {
        org_id: ws.orgId,
        created_at: "2026-02-05T15:00:00Z",
        scheduled_for: "2026-02-05T15:00:00Z",
        showed: true,
        closed: true,
        contract_value_cents: 1_350_000,
        cash_collected_cents: 0,
        original_currency: "CAD",
      },
      {
        org_id: ws.orgId,
        created_at: "2026-03-05T15:00:00Z",
        showed: true,
        closed: true,
        contract_value_cents: 600_000,
        cash_collected_cents: 0,
        original_currency: "USD",
      },
    ] as never);
    if (error) throw new Error(`seed calls: ${error.message}`);
  });

  afterAll(async () => {
    if (ws) await teardownTestWorkspace(admin, ws);
    if (other) await teardownTestWorkspace(admin, other);
  });

  it("totals each month the hub's way, from the caller's workspace only", async () => {
    const board = await getPeriodBoard(ws.userClient, ws.userId, "UTC", async (c, d) =>
      c === "CAD" && d === "2026-02-05" ? { rate: 1.35 } : null,
    );
    const byKey = Object.fromEntries(board.grains.month.map((m) => [m.key, m]));
    expect(byKey["2026-01"]).toMatchObject({ cash: 10_000_000, payments: 1 });
    // Feb: only a refunded payment here, and the other workspace's $990K is not ours.
    expect(byKey["2026-02"]).toMatchObject({ cash: 0, payments: 0, revenue: 1_000_000, closes: 1 });
    expect(byKey["2026-03"]).toMatchObject({ cash: 9_000_000, payments: 2, revenue: 600_000 });
    expect(board.fxIncomplete).toBe(false);

    const cash = rankPeriods(board.grains.month, "cash", "month", "2026-03-20");
    expect(cash.top.map((p) => p.label)).toEqual(["Jan 2026", "Mar 2026"]);
    expect(cash.current).toMatchObject({ rank: 2, of: 2 });
  });

  it("flags money it couldn't convert instead of guessing", async () => {
    const board = await getPeriodBoard(ws.userClient, ws.userId, "UTC", async () => null);
    expect(board.fxIncomplete).toBe(true);
    expect(board.grains.month.find((m) => m.key === "2026-02")?.revenue).toBe(0);
  });
});
