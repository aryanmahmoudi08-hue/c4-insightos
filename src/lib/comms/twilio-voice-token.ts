/**
 * A Twilio Access Token for the Voice JavaScript SDK, built by hand.
 *
 * The format is a plain HS256 JWT (Twilio's "fpa" token): signed with an API
 * Key Secret, issued by the API Key SID, for the Account SID, carrying a
 * voice grant that names the TwiML App outgoing calls run through. Building
 * it here avoids pulling the whole `twilio` Node library into the server
 * bundle for one signature. Same claims the official helper writes
 * (twilio.jwt.AccessToken + VoiceGrant).
 *
 * Server-only: it needs the API Key Secret.
 */
import { createHmac } from "node:crypto";

const b64url = (input: string | Buffer) =>
  Buffer.from(input).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

/** Voice SDK identities may only use letters, digits and underscores, ≤121 chars. */
export function voiceIdentityForUser(userId: string): string {
  return `u_${userId.replace(/[^A-Za-z0-9]/g, "_")}`.slice(0, 121);
}

/** The user id back from an identity, or the caller's "client:u_…" From. */
export function userIdFromVoiceIdentity(identity: string | null | undefined): string | null {
  const id = (identity ?? "").replace(/^client:/, "");
  const m =
    /^u_([0-9a-fA-F]{8})_([0-9a-fA-F]{4})_([0-9a-fA-F]{4})_([0-9a-fA-F]{4})_([0-9a-fA-F]{12})$/.exec(
      id,
    );
  return m ? `${m[1]}-${m[2]}-${m[3]}-${m[4]}-${m[5]}`.toLowerCase() : null;
}

export function buildVoiceAccessToken(input: {
  accountSid: string;
  apiKeySid: string;
  apiKeySecret: string;
  twimlAppSid: string;
  identity: string;
  /** Seconds; Twilio allows up to 24 h. An hour keeps a leaked token short-lived. */
  ttlSeconds?: number;
  now?: Date;
}): string {
  const iat = Math.floor((input.now ?? new Date()).getTime() / 1000);
  const ttl = Math.min(Math.max(input.ttlSeconds ?? 3600, 60), 86400);
  const header = { alg: "HS256", typ: "JWT", cty: "twilio-fpa;v=1" };
  const payload = {
    jti: `${input.apiKeySid}-${iat}`,
    iss: input.apiKeySid,
    sub: input.accountSid,
    iat,
    exp: iat + ttl,
    grants: {
      identity: input.identity,
      voice: {
        // Outbound only: nobody can ring a rep's browser through this app.
        incoming: { allow: false },
        outgoing: { application_sid: input.twimlAppSid },
      },
    },
  };
  const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const signature = b64url(createHmac("sha256", input.apiKeySecret).update(signingInput).digest());
  return `${signingInput}.${signature}`;
}
