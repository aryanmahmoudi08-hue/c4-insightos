import { describe, expect, it } from "vitest";
import { ago, webhookHealthLine, type WebhookHealthRow } from "./webhook-health";
import { rejectionReason } from "./webhook-rejections.server";

const now = new Date("2026-12-03T12:00:00Z");
const row = (r: Partial<WebhookHealthRow>): WebhookHealthRow => ({
  connector_id: "whop",
  last_received_at: null,
  last_rejected_at: null,
  last_rejected_status: null,
  last_rejected_reason: null,
  rejected_count: 0,
  ...r,
});

describe("webhookHealthLine", () => {
  it("says nothing has arrived for a connection that's never received anything", () => {
    expect(webhookHealthLine(undefined, "Whop", now)).toEqual({
      tone: "idle",
      text: "Nothing received from Whop yet",
    });
  });

  it("shows when the last event was accepted", () => {
    expect(
      webhookHealthLine(row({ last_received_at: "2026-12-03T09:00:00Z" }), "Whop", now),
    ).toEqual({ tone: "ok", text: "Last received 3 h ago" });
  });

  it("warns when the latest attempt was refused, with what to do about a bad secret", () => {
    const line = webhookHealthLine(
      row({
        last_received_at: "2026-12-01T09:00:00Z",
        last_rejected_at: "2026-12-03T11:30:00Z",
        last_rejected_status: 401,
        last_rejected_reason: "Invalid signature",
      }),
      "Whop",
      now,
    );
    expect(line.tone).toBe("warn");
    expect(line.text).toBe("Last attempt from Whop was refused 30 min ago: Invalid signature");
    expect(line.hint).toMatch(/secret saved here doesn't match/);
  });

  it("treats a refusal as history once a later event is accepted", () => {
    expect(
      webhookHealthLine(
        row({
          last_received_at: "2026-12-03T11:00:00Z",
          last_rejected_at: "2026-12-03T10:00:00Z",
          last_rejected_status: 401,
        }),
        "Whop",
        now,
      ).tone,
    ).toBe("ok");
  });
});

describe("ago", () => {
  it("rounds to the unit a person would say", () => {
    expect(ago("2026-12-03T11:59:30Z", now)).toBe("just now");
    expect(ago("2026-12-03T11:55:00Z", now)).toBe("5 min ago");
    expect(ago("2026-12-02T12:00:00Z", now)).toBe("24 h ago");
    expect(ago("2026-11-29T12:00:00Z", now)).toBe("4 days ago");
  });
});

describe("rejectionReason", () => {
  it("uses the route's own error message, else the status", async () => {
    expect(
      await rejectionReason(Response.json({ error: "Invalid signature" }, { status: 401 })),
    ).toBe("Invalid signature");
    expect(await rejectionReason(new Response("nope", { status: 400 }))).toBe("HTTP 400");
  });

  it("leaves the response readable for the provider", async () => {
    const res = Response.json({ error: "Bad" }, { status: 400 });
    await rejectionReason(res);
    expect(await res.json()).toEqual({ error: "Bad" });
  });
});
