import { describe, expect, it } from "vitest";
import { svixSignature, verifySvix } from "./resend-signature";

// The worked example from Svix's "verifying payloads manually" docs.
const secret = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
const id = "msg_p5jXN8AQM9LWM0D4loKWxJek";
const timestamp = "1614265330";
const body = '{"test": 2432232314}';
const at = new Date(1614265330 * 1000);

describe("verifySvix", () => {
  it("matches Svix's published example", () => {
    expect(svixSignature(secret, id, timestamp, body)).toBe(
      "g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
    );
  });

  it("accepts a good signature, also among several during a secret rotation", () => {
    const sig = `v1,${svixSignature(secret, id, timestamp, body)}`;
    expect(verifySvix(secret, { id, timestamp, signature: sig }, body, at).ok).toBe(true);
    expect(verifySvix(secret, { id, timestamp, signature: `v1,AAAA ${sig}` }, body, at).ok).toBe(
      true,
    );
  });

  it("refuses a changed body, a wrong secret, missing headers and an old timestamp", () => {
    const sig = `v1,${svixSignature(secret, id, timestamp, body)}`;
    expect(verifySvix(secret, { id, timestamp, signature: sig }, `${body} `, at).ok).toBe(false);
    expect(verifySvix("whsec_c2VjcmV0", { id, timestamp, signature: sig }, body, at).ok).toBe(
      false,
    );
    expect(verifySvix(secret, { id, timestamp, signature: null }, body, at).ok).toBe(false);
    const later = new Date(at.getTime() + 6 * 60_000);
    expect(verifySvix(secret, { id, timestamp, signature: sig }, body, later)).toEqual({
      ok: false,
      reason: "Timestamp too old or in the future",
    });
  });
});
