/**
 * Home "Your numbers", against a real migrated database through the
 * caller's own RLS-scoped client: a closer linked by account gets only their
 * own call reports, commission at the workspace's rate and verified cash from
 * a real payment; a setter found by name gets their EOD reports and their
 * leads' applications; someone not on the roster gets nothing.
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
import { getMyNumbers } from "../my-numbers.server";

const testUrl = process.env.TEST_SUPABASE_URL ?? "";
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(testUrl);

const PERIOD = { from: "2026-12-01", to: "2026-12-11", timeZone: "UTC" };

describe.skipIf(!isLocal)("your numbers on Home", () => {
  const admin = adminClient();
  let ws: TestWorkspace;
  let stranger: TestWorkspace;
  let closerId: string;
  let setterId: string;

  async function insert(table: string, rows: object | object[]) {
    const { data, error } = await admin
      .from(table as never)
      .insert(rows as never)
      .select("id");
    if (error) throw new Error(`seed ${table}: ${error.message}`);
    return (data ?? []) as { id: string }[];
  }

  beforeAll(async () => {
    // Verified cash reads payments with the service-role client.
    process.env.SUPABASE_URL = testUrl;
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
    ws = await createTestWorkspace(admin, "my-numbers");
    stranger = await createTestWorkspace(admin, "my-numbers-stranger");
    [{ id: closerId }] = await insert("team_members", {
      org_id: ws.orgId,
      name: "Casey Closer",
      role: "closer",
      user_id: ws.userId,
    });
    [{ id: setterId }] = await insert("team_members", {
      org_id: ws.orgId,
      name: "Sam Setter",
      role: "dm_setter",
    });
    await insert("team_members", { org_id: ws.orgId, name: "Other Closer", role: "closer" });
    // Sam has a rate of their own; Casey uses the closer rate.
    await admin
      .from("organizations")
      .update({
        settings: {
          commissions: {
            closerPct: 10,
            setterPct: 5,
            dialerPct: null,
            byMember: { [setterId]: 6 },
            selfSetEarnsSetterRate: true,
          },
        },
      } as never)
      .eq("id", ws.orgId);

    const call = (closer: string, at: string, extra: object = {}) => ({
      org_id: ws.orgId,
      closer_name: closer,
      scheduled_for: at,
      created_at: at,
      showed: true,
      closed: false,
      cash_collected_cents: 0,
      contract_value_cents: 0,
      original_currency: "USD",
      self_booked: false,
      ...extra,
    });
    await insert("calls", [
      // Casey set this one themselves.
      call("casey closer", "2026-12-03T15:00:00Z", {
        self_booked: true,
        closed: true,
        cash_collected_cents: 400_000,
        contract_value_cents: 1_200_000,
      }),
      call("Casey Closer", "2026-12-04T15:00:00Z"),
      call("Casey Closer", "2026-11-20T15:00:00Z", { cash_collected_cents: 999_000 }),
      call("Other Closer", "2026-12-05T15:00:00Z", { cash_collected_cents: 777_000 }),
      // Logged under a different name but by Casey's account: still Casey's.
      call("C. Closer", "2026-12-06T15:00:00Z", { closer_id: ws.userId }),
      // Someone else's account, even with Casey's name typed: not Casey's.
      call("Casey Closer", "2026-12-07T15:00:00Z", {
        closer_id: stranger.userId,
        cash_collected_cents: 555_000,
      }),
    ]);
    await insert("payments", {
      org_id: ws.orgId,
      amount_cents: 300_000,
      currency: "USD",
      original_amount_cents: 300_000,
      original_currency: "USD",
      fx_rate: 1,
      fx_source: "identity",
      status: "paid",
      collected_at: "2026-12-03T16:00:00Z",
      processor: "zelle",
      closer_member_id: closerId,
    });

    await insert("setter_activity", [
      {
        org_id: ws.orgId,
        team_member_name: "Sam Setter",
        role: "dm_setter",
        activity_date: "2026-12-02",
        sets: 6,
        live_calls: 4,
        closes: 1,
        cash_collected_cents: 200_000,
        total_revenue_cents: 600_000,
      },
      {
        org_id: ws.orgId,
        team_member_name: "Someone Else",
        role: "dm_setter",
        activity_date: "2026-12-02",
        sets: 50,
        cash_collected_cents: 5_000_000,
      },
    ]);
    const lead = (extra: object) => ({
      org_id: ws.orgId,
      full_name: "Applicant",
      created_at: "2026-12-06T12:00:00Z",
      dm_setter_member_id: setterId,
      application_partial: false,
      application_data: { goal: "switch careers" },
      ...extra,
    });
    await insert("leads", [
      lead({}),
      lead({ application_partial: true }),
      lead({ application_data: {} }),
      lead({ dm_setter_member_id: null }),
    ]);
  });

  afterAll(async () => {
    if (ws) await teardownTestWorkspace(admin, ws);
    if (stranger) await teardownTestWorkspace(admin, stranger);
  });

  it("gives a closer their own call reports, commission and verified cash", async () => {
    const r = await getMyNumbers(ws.userClient, ws.userId, PERIOD);
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.matchedBy).toBe("account");
    expect(r.numbers).toMatchObject({
      kind: "closer",
      cashCents: 400_000,
      revenueCents: 1_200_000,
      // 10% of $4,000, plus the 5% setter share on the self-set call.
      commission: expect.objectContaining({
        pct: 10,
        ownRate: false,
        cents: 40_000,
        selfSet: { pct: 5, cashCents: 400_000, cents: 20_000 },
        totalCents: 60_000,
      }),
      verified: { cents: 300_000, payments: 1 },
      counts: { booked: 3, showed: 3, closes: 1, payments: 1, applications: null },
    });
  });

  it("finds a setter by name and counts their EOD reports and applications", async () => {
    await admin
      .from("team_members")
      .update({ user_id: null } as never)
      .eq("id", closerId);
    await admin.from("profiles").upsert({ id: ws.userId, display_name: "Sam Setter" } as never);
    try {
      const r = await getMyNumbers(ws.userClient, ws.userId, PERIOD, {
        verifiedFor: async () => null,
      });
      expect(r.status).toBe("ok");
      if (r.status !== "ok") return;
      expect(r.matchedBy).toBe("name");
      expect(r.numbers).toMatchObject({
        kind: "setter",
        cashCents: 200_000,
        revenueCents: 600_000,
        commission: expect.objectContaining({ pct: 6, ownRate: true, totalCents: 12_000 }),
        verified: null,
        counts: { booked: 6, showed: 4, closes: 1, applications: 1, payments: null },
      });
    } finally {
      await admin
        .from("team_members")
        .update({ user_id: ws.userId } as never)
        .eq("id", closerId);
    }
  });

  it("returns nothing for someone who isn't on the roster", async () => {
    await admin
      .from("team_members")
      .update({ user_id: null } as never)
      .eq("id", closerId);
    await admin.from("profiles").upsert({ id: ws.userId, display_name: "Nobody Here" } as never);
    try {
      expect(await getMyNumbers(ws.userClient, ws.userId, PERIOD)).toEqual({
        status: "not_on_roster",
      });
    } finally {
      await admin
        .from("team_members")
        .update({ user_id: ws.userId } as never)
        .eq("id", closerId);
    }
  });
});
