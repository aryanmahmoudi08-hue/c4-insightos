/**
 * Who an SMS blast reaches, against a real migrated database: clients (by
 * status and offer, with their lead's number when they have none) and the
 * "applied, not booked" lead segment. Nothing is sent: creating a blast only
 * queues it.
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

const testUrl = process.env.TEST_SUPABASE_URL ?? "";
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(testUrl);

describe.skipIf(!isLocal)("SMS blast audiences", () => {
  const admin = adminClient();
  let ws: TestWorkspace;
  let blasts: typeof import("../comms/sms-blasts.server");
  const envBefore = { ...process.env };

  async function lead(o: Record<string, unknown>) {
    const { data, error } = await admin
      .from("leads")
      .insert({ org_id: ws.orgId, ...o })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return data.id as string;
  }
  async function client(o: Record<string, unknown>) {
    const { error } = await admin.from("clients").insert({ org_id: ws.orgId, ...o });
    if (error) throw new Error(error.message);
  }

  beforeAll(async () => {
    process.env.SUPABASE_URL = testUrl;
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
    blasts = await import("../comms/sms-blasts.server");
    ws = await createTestWorkspace(admin, "sms-blast-audiences");
    const { error } = await admin.from("crm_communication_accounts").insert({
      org_id: ws.orgId,
      provider: "sendblue",
      channel: "sms",
      address_value: "+15550002222",
      connection_status: "connected",
      is_default: true,
      settings: {},
    });
    if (error) throw new Error(error.message);
  });
  afterAll(async () => {
    process.env = envBefore;
    if (ws) await teardownTestWorkspace(admin, ws);
  });

  it("clients: filtered by status and offer, falling back to their lead's number", async () => {
    const withLead = await lead({ full_name: "Ava Lin", phone: "+1 555 234 1111" });
    await client({
      full_name: "Ava Lin",
      lead_id: withLead,
      status: "active",
      offer_name: "Accelerator",
    });
    await client({
      full_name: "Ben Ito",
      phone: "555-234-2222",
      status: "active",
      offer_name: "Accelerator",
    });
    await client({
      full_name: "Cam Roe",
      phone: "555-234-3333",
      status: "completed",
      offer_name: "Accelerator",
    });
    await client({
      full_name: "Dee Fox",
      phone: "555-234-4444",
      status: "active",
      offer_name: "Mastermind",
    });
    await client({ full_name: "Eli Moe", status: "active", offer_name: "Accelerator" });

    const audience = {
      kind: "clients" as const,
      clientStatuses: ["active"],
      offers: ["Accelerator"],
    };
    const pv = await blasts.previewAudience(ws.orgId, ws.userId, audience);
    expect(pv).toMatchObject({ matched: 3, sendable: 2, skipped: { noPhone: 1 } });

    const { blastId, queued } = await blasts.createBlast(ws.orgId, ws.userId, {
      name: "Q&A tonight",
      body: "Hey {first_name}, live Q&A tonight at 7.",
      footer: true,
      audience,
    });
    expect(queued).toBe(2);
    const { data: rows } = await admin
      .from("sms_blast_recipients")
      .select("phone, lead_id, status")
      .eq("blast_id", blastId)
      .order("phone");
    expect(rows).toEqual([
      { phone: "+15552341111", lead_id: withLead, status: "queued" },
      { phone: "+15552342222", lead_id: null, status: "queued" },
    ]);
  });

  it("applied, not booked: full applications with no call, by lead or by email", async () => {
    const app = { application_data: { revenue: "$10k/mo" } };
    const waiting = await lead({ full_name: "Fay Orr", phone: "555-345-1111", ...app });
    const booked = await lead({ full_name: "Gus Pye", phone: "555-345-2222", ...app });
    await lead({ full_name: "Hal Qin", phone: "555-345-3333", email: "Hal@Example.com", ...app });
    await lead({
      full_name: "Ida Rue",
      phone: "555-345-4444",
      application_data: { r: 1 },
      application_partial: true,
    });
    await lead({ full_name: "Jo Sun", phone: "555-345-5555" });
    await admin.from("calls").insert([
      { org_id: ws.orgId, lead_id: booked, status: "booked" },
      { org_id: ws.orgId, lead_email: "Hal@Example.com", status: "booked" },
    ]);

    const pv = await blasts.previewAudience(ws.orgId, ws.userId, { appliedNotBooked: true });
    expect(pv.sendable).toBe(1);
    expect(pv.sample).toEqual(["Fay Orr"]);
    const { blastId } = await blasts.createBlast(ws.orgId, ws.userId, {
      name: "Book your call",
      body: "Hey {first_name}, still keen to chat?",
      footer: true,
      audience: { appliedNotBooked: true },
    });
    const { data: rows } = await admin
      .from("sms_blast_recipients")
      .select("lead_id")
      .eq("blast_id", blastId);
    expect(rows).toEqual([{ lead_id: waiting }]);
  });
});
