import { describe, expect, it } from "vitest";
import { linkPaymentsToCalls } from "./payment-call-link";

const calls = [
  { id: "c1", lead_id: "L1", closed: false, scheduled_for: "2026-11-01T10:00:00Z" },
  { id: "c2", lead_id: "L1", closed: true, scheduled_for: "2026-11-03T10:00:00Z" },
  { id: "c3", lead_id: "L1", closed: false, scheduled_for: "2026-11-09T10:00:00Z" },
  { id: "c4", lead_id: "L2", closed: false, scheduled_for: "2026-11-02T10:00:00Z" },
];
const clients = [
  { id: "k1", lead_id: "L1" },
  { id: "k2", lead_id: "L2" },
  { id: "k3", lead_id: "L9" },
];

describe("linking a payment to its sales call", () => {
  it("goes client → lead → that lead's closed call", () => {
    const [p] = linkPaymentsToCalls(calls, clients, [{ call_id: null, client_id: "k1" }]);
    expect(p.call_id).toBe("c2");
  });

  it("falls back to the lead's latest call when none closed", () => {
    const [p] = linkPaymentsToCalls(calls, clients, [{ call_id: null, client_id: "k2" }]);
    expect(p.call_id).toBe("c4");
  });

  it("keeps an explicit call id", () => {
    const [p] = linkPaymentsToCalls(calls, clients, [{ call_id: "c1", client_id: "k1" }]);
    expect(p.call_id).toBe("c1");
  });

  it("leaves payments it can't place unlinked", () => {
    const out = linkPaymentsToCalls(calls, clients, [
      { call_id: null, client_id: "k3" },
      { call_id: null, client_id: null },
      { call_id: "elsewhere", client_id: null },
    ]);
    expect(out.map((p) => p.call_id)).toEqual([null, null, null]);
  });
});
