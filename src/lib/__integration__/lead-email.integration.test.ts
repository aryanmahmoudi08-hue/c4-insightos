/**
 * Email through Resend, against a real migrated database with Resend itself
 * faked: a dialer emails a pool lead (claiming it), the lead replies and it
 * lands in their thread, a bounce stops further email, the unsubscribe link
 * works only with its own token, a queued mentee reminder sends once, and a
 * repeated webhook changes nothing.
 *
 * Only runs when the throwaway test database is on this machine.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  adminClient,
  createTestWorkspace,
  teardownTestWorkspace,
  type TestWorkspace,
} from "./helpers";
import { sendLeadEmail, type Send } from "../comms/lead-email.server";
import { handleResendEvent, unsubscribeFromLink } from "../comms/resend-webhook.server";
import { processScheduledEmails } from "../comms/scheduled-email.server";
import { loadConversation } from "../conversation.server";
import type { SendEmailInput } from "../comms/resend.server";

const testUrl = process.env.TEST_SUPABASE_URL ?? "";
const anonKey = process.env.TEST_SUPABASE_PUBLISHABLE_KEY ?? "";
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(testUrl);

describe.skipIf(!isLocal)("email through Resend", () => {
  const admin = adminClient();
  let ws: TestWorkspace;
  let dialerId = "";
  let dialerClient: SupabaseClient;
  const sent: SendEmailInput[] = [];
  let nextId = 1;
  const fakeSend: Send = async (input) => {
    sent.push(input);
    return { ok: true, id: `re_${nextId++}` };
  };
  const envBefore = { ...process.env };

  async function newLead(extra: Record<string, unknown> = {}) {
    const { data, error } = await admin
      .from("leads")
      .insert({
        org_id: ws.orgId,
        full_name: "Dana Reed",
        email: "Dana.Reed@Example.com",
        ...extra,
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return data.id as string;
  }

  beforeAll(async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    process.env.RESEND_WEBHOOK_SECRET = "whsec_dGVzdA==";
    process.env.APP_URL = "https://app.test";
    ws = await createTestWorkspace(admin, "lead-email");
    const email = `dialer-${Date.now()}@example.test`;
    const password = `Test-${Math.random().toString(36).slice(2, 12)}!`;
    const { data } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    dialerId = data.user!.id;
    await admin
      .from("memberships")
      .insert({ org_id: ws.orgId, user_id: dialerId, role: "inbound_dialer" });
    await admin.from("profiles").upsert({ id: dialerId, display_name: "Maya" });
    const signIn = createClient(testUrl, anonKey, { auth: { persistSession: false } });
    const { data: sess } = await signIn.auth.signInWithPassword({ email, password });
    dialerClient = createClient(testUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${sess.session!.access_token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error } = await admin.from("crm_communication_accounts").insert({
      org_id: ws.orgId,
      provider: "resend",
      channel: "email",
      address_value: "team@mail.brand.test",
      display_name: "Brand Coaching",
      external_account_id: "dom_1",
      connection_status: "connected",
      is_default: true,
      settings: { domain: "mail.brand.test", status: "verified", records: [] },
    });
    if (error) throw new Error(error.message);
  });
  afterAll(async () => {
    process.env = envBefore;
    if (ws) await teardownTestWorkspace(admin, ws);
    if (dialerId) await admin.auth.admin.deleteUser(dialerId);
  });

  it("emailing a pool lead claims it, counts as reaching out, and shows in the thread", async () => {
    const leadId = await newLead();
    const { messageId } = await sendLeadEmail(
      admin,
      {
        orgId: ws.orgId,
        userId: dialerId,
        leadId,
        subject: "Your call",
        body: "Hi Dana,\n\nThursday?",
      },
      fakeSend,
    );
    const out = sent.at(-1)!;
    expect(out.to).toBe("dana.reed@example.com");
    expect(out.from).toBe('"Maya" <team@mail.brand.test>');
    expect(out.replyTo).toBe("team@mail.brand.test");
    expect(out.headers?.["List-Unsubscribe"]).toMatch(
      new RegExp(`^<https://app\\.test/api/public/email-unsubscribe\\?m=${messageId}&t=`),
    );
    expect(out.idempotencyKey).toBe(messageId);

    const { data: lead } = await admin
      .from("leads")
      .select("claimed_by, claim_worked_at")
      .eq("id", leadId)
      .single();
    expect(lead!.claimed_by).toBe(dialerId);
    expect(lead!.claim_worked_at).not.toBeNull();

    const conv = await loadConversation(admin, { orgId: ws.orgId, leadId, userId: dialerId });
    const emails = conv.thread!.messages.filter((m) => m.kind === "email");
    expect(emails).toEqual([
      expect.objectContaining({
        direction: "outbound",
        subject: "Your call",
        status: "sent",
        author: "Maya",
      }),
    ]);
    expect(conv.thread!.lastSubject).toBe("Your call");
  });

  it("a reply comes back into the lead's thread, without the quoted email", async () => {
    const leadId = await newLead({ email: "sam_o@example.com", full_name: "Sam O" });
    const evt = {
      type: "email.received",
      data: {
        email_id: "rcv_1",
        from: "Sam O <SAM_O@example.com>",
        to: ["team@mail.brand.test"],
        subject: "Re: Your call",
        created_at: new Date().toISOString(),
      },
    };
    const fetched: string[] = [];
    const getReceived = async (id: string) => {
      fetched.push(id);
      return {
        ok: true as const,
        data: {
          id,
          text: "Thursday works.\n\nOn Mon, Dec 7 Maya <team@mail.brand.test> wrote:\n> Hi",
        },
      };
    };
    expect(await handleResendEvent(admin, "msg_r1", evt, getReceived)).toBe("reply added to lead");
    // Resend retries with the same event: nothing changes.
    expect(await handleResendEvent(admin, "msg_r1", evt, getReceived)).toBe("duplicate");
    expect(fetched).toEqual(["rcv_1"]);

    const conv = await loadConversation(admin, { orgId: ws.orgId, leadId, userId: ws.userId });
    expect(conv.thread!.messages).toEqual([
      expect.objectContaining({ kind: "email", direction: "inbound", body: "Thursday works." }),
    ]);
  });

  it("mail to a domain no workspace sends from is ignored", async () => {
    const r = await handleResendEvent(admin, "msg_x", {
      type: "email.received",
      data: { email_id: "rcv_x", from: "a@b.com", to: ["hi@someone-else.test"] },
    });
    expect(r).toMatch(/^ignored/);
  });

  it("delivery moves forward, and a hard bounce stops all email to that address", async () => {
    const leadId = await newLead({ email: "gone@example.com" });
    await sendLeadEmail(
      admin,
      { orgId: ws.orgId, userId: ws.userId, leadId, subject: "Hi", body: "Hello" },
      fakeSend,
    );
    const resendId = `re_${nextId - 1}`;
    const ev = (type: string, extra: Record<string, unknown> = {}) => ({
      type,
      data: { email_id: resendId, to: ["gone@example.com"], ...extra },
    });
    await handleResendEvent(admin, "e1", ev("email.delivered"));
    await handleResendEvent(admin, "e2", ev("email.sent")); // late, out of order
    let { data: msg } = await admin
      .from("crm_communication_messages")
      .select("status")
      .eq("external_message_id", resendId)
      .single();
    expect(msg!.status).toBe("delivered");

    await handleResendEvent(
      admin,
      "e3",
      ev("email.bounced", {
        bounce: { type: "Permanent", subType: "General", message: "No such user" },
      }),
    );
    ({ data: msg } = await admin
      .from("crm_communication_messages")
      .select("status, error_message")
      .eq("external_message_id", resendId)
      .single());
    expect(msg).toEqual({ status: "bounced", error_message: "Bounced: No such user" });
    await expect(
      sendLeadEmail(
        admin,
        { orgId: ws.orgId, userId: ws.userId, leadId, subject: "Again", body: "Hello?" },
        fakeSend,
      ),
    ).rejects.toThrow(/bounced/);
  });

  it("the unsubscribe link works only with the token that email carried", async () => {
    const leadId = await newLead({ email: "unsub@example.com" });
    const { messageId } = await sendLeadEmail(
      admin,
      { orgId: ws.orgId, userId: ws.userId, leadId, subject: "Hi", body: "Hello" },
      fakeSend,
    );
    const token = new URL(sent.at(-1)!.headers!["List-Unsubscribe"].slice(1, -1)).searchParams.get(
      "t",
    )!;
    const tampered = `${token.slice(0, -1)}${token.endsWith("x") ? "y" : "x"}`;
    expect(await unsubscribeFromLink(admin, messageId, tampered)).toBeNull();
    expect(await unsubscribeFromLink(admin, messageId, token)).toBe("unsub@example.com");
    const conv = await loadConversation(admin, { orgId: ws.orgId, leadId, userId: ws.userId });
    expect(conv.thread!.emailBlocked).toMatch(/unsubscribed/);
  });

  it("a queued mentee reminder sends once, at its time", async () => {
    const { data: client } = await admin
      .from("clients")
      .insert({ org_id: ws.orgId, full_name: "Mentee One", email: "mentee@example.com" })
      .select("id")
      .single();
    const due = new Date(Date.now() - 60_000).toISOString();
    const { data: row } = await admin
      .from("scheduled_communications")
      .insert({
        org_id: ws.orgId,
        client_id: client!.id,
        trigger_type: "payment_due",
        channel: "email",
        scheduled_for: due,
        subject: "Upcoming payment reminder",
        body: "Hi, your next payment is coming up.",
        send_status: "queued",
      })
      .select("id")
      .single();
    const before = sent.length;
    const [a, b] = await Promise.all([
      processScheduledEmails(admin, new Date(), fakeSend),
      processScheduledEmails(admin, new Date(), fakeSend),
    ]);
    expect(a.sent + b.sent).toBe(1);
    expect(sent.length - before).toBe(1);
    expect(sent.at(-1)!.idempotencyKey).toBe(`scheduled:${row!.id}`);
    const { data: after } = await admin
      .from("scheduled_communications")
      .select("send_status, message_id")
      .eq("id", row!.id)
      .single();
    expect(after!.send_status).toBe("sent");
    expect(after!.message_id).not.toBeNull();
  });

  it("a rep can't clear the do-not-email list from the browser", async () => {
    const { error } = await dialerClient
      .from("email_suppressions")
      .delete()
      .eq("org_id", ws.orgId)
      .eq("email", "gone@example.com");
    const { data } = await admin
      .from("email_suppressions")
      .select("reason")
      .eq("org_id", ws.orgId)
      .eq("email", "gone@example.com")
      .single();
    expect(data!.reason).toBe("bounce");
    if (error) expect(error.message).toMatch(/permission|denied|policy/i);
  });
});
