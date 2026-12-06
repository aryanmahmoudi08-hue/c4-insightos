import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { formatPhone, toE164 } from "./phone";
import {
  buildVoiceAccessToken,
  userIdFromVoiceIdentity,
  voiceIdentityForUser,
} from "./twilio-voice-token";
import { dialLeadTwiml, noticeTwiml, sessionStatusFromTwilio, xmlEscape } from "./dialer-twiml";
import {
  isOptInReply,
  isOptOutReply,
  preReplyIssues,
  renderSmsBody,
  sendBudget,
  sendWindowOpen,
} from "./sms-rules";

describe("toE164", () => {
  it("reads the ways people type US numbers", () => {
    for (const raw of ["(555) 234-5678", "555.234.5678", "+1 555 234 5678", "1-555-234-5678"])
      expect(toE164(raw), raw).toBe("+15552345678");
  });
  it("keeps international numbers given with a plus", () => {
    expect(toE164("+44 20 7946 0958")).toBe("+442079460958");
  });
  it("rejects what cannot be dialled", () => {
    for (const raw of ["", "abc", "12345", "(055) 234-5678", "+1 555 034 5678"])
      expect(toE164(raw), raw).toBeNull();
  });
  it("formats US numbers for people", () => {
    expect(formatPhone("+15552345678")).toBe("(555) 234-5678");
  });
});

describe("voice access token", () => {
  const userId = "3f2b8c1a-9d4e-4f6a-8b2c-1d3e5f7a9b0c";
  it("round-trips the user through the identity", () => {
    const identity = voiceIdentityForUser(userId);
    expect(identity).toMatch(/^[A-Za-z0-9_]+$/);
    expect(userIdFromVoiceIdentity(`client:${identity}`)).toBe(userId);
    expect(userIdFromVoiceIdentity("client:someone_else")).toBeNull();
  });

  it("is a Twilio fpa JWT signed with the API key secret, outbound only", () => {
    const now = new Date("2026-11-29T12:00:00Z");
    const token = buildVoiceAccessToken({
      accountSid: "ACxxx",
      apiKeySid: "SKxxx",
      apiKeySecret: "secret",
      twimlAppSid: "APxxx",
      identity: "u_test",
      now,
    });
    const [h, p, sig] = token.split(".");
    const dec = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString());
    expect(dec(h)).toEqual({ alg: "HS256", typ: "JWT", cty: "twilio-fpa;v=1" });
    const payload = dec(p);
    expect(payload).toMatchObject({
      iss: "SKxxx",
      sub: "ACxxx",
      exp: payload.iat + 3600,
      grants: {
        identity: "u_test",
        voice: { incoming: { allow: false }, outgoing: { application_sid: "APxxx" } },
      },
    });
    const expected = createHmac("sha256", "secret").update(`${h}.${p}`).digest("base64url");
    expect(sig).toBe(expected);
  });
});

describe("dialer TwiML", () => {
  it("dials the lead from our number, records from answer, and reports back", () => {
    const xml = dialLeadTwiml({
      leadNumber: "+15552345678",
      callerId: "+15559876543",
      noticeUrl: "https://app/notice",
      statusUrl: "https://app/status?session=s1&x=1",
      recordingUrl: "https://app/recording?session=s1",
      record: true,
    });
    expect(xml).toContain('callerId="+15559876543"');
    expect(xml).toContain('record="record-from-answer-dual"');
    expect(xml).toContain('url="https://app/notice"');
    expect(xml).toContain("session=s1&amp;x=1");
    expect(xml).toContain(">+15552345678</Number>");
  });
  it("leaves recording off when asked", () => {
    expect(
      dialLeadTwiml({
        leadNumber: "+1",
        callerId: "+1",
        noticeUrl: "",
        statusUrl: "",
        recordingUrl: "",
        record: false,
      }),
    ).not.toContain("record=");
  });
  it("speaks the recording notice", () => {
    expect(noticeTwiml()).toContain("may be recorded");
    expect(xmlEscape(`<a & "b">`)).toBe("&lt;a &amp; &quot;b&quot;&gt;");
  });
  it("maps Twilio statuses", () => {
    expect(sessionStatusFromTwilio("in-progress")).toBe("answered");
    expect(sessionStatusFromTwilio("no-answer")).toBe("no_answer");
    expect(sessionStatusFromTwilio("weird")).toBeNull();
  });
});

describe("SMS rules", () => {
  it("recognises opt-out and opt-in replies, and nothing else", () => {
    for (const b of ["STOP", "stop", " Stop. ", "unsubscribe", "Opt out"])
      expect(isOptOutReply(b), b).toBe(true);
    for (const b of ["please stop calling at work", "stopping by later", ""])
      expect(isOptOutReply(b), b).toBe(false);
    expect(isOptInReply("start")).toBe(true);
  });

  it("fills the first name and adds the opt-out footer", () => {
    expect(renderSmsBody("Hey {first_name}!", { full_name: "Ada Lovelace" }, true)).toBe(
      "Hey Ada!\n\nReply STOP to opt out",
    );
    expect(renderSmsBody("Hey { first_name }", { full_name: null }, false)).toBe("Hey there");
  });

  it("flags what Sendblue declines before someone has replied", () => {
    const codes = (t: string) => preReplyIssues(t, true).map((i) => i.code);
    expect(codes("Hey {first_name}, still interested? Reply YES")).toEqual([]);
    expect(codes("Book here: https://cal.com/x")).toContain("link");
    expect(codes("Book at careeraiaccelerator.com")).toContain("link");
    expect(codes("Call me at (555) 234-5678")).toContain("phone");
    expect(codes("Email me a@b.co")).toContain("email");
    expect(codes("x".repeat(290))).toContain("too_long");
  });

  const pacing = { perHour: 15, perDay: 50, quietEndHour: 9, quietStartHour: 20 };
  it("only sends during the day in the business timezone", () => {
    const tz = "America/New_York";
    expect(sendWindowOpen(tz, pacing, new Date("2026-11-29T15:00:00Z"))).toBe(true); // 10 AM
    expect(sendWindowOpen(tz, pacing, new Date("2026-11-30T02:00:00Z"))).toBe(false); // 9 PM
    expect(sendWindowOpen("", pacing, new Date())).toBe(false);
  });

  it("paces under both the hourly and daily caps", () => {
    expect(sendBudget(0, 0, pacing)).toBe(15);
    expect(sendBudget(10, 40, pacing)).toBe(5);
    expect(sendBudget(0, 48, pacing)).toBe(2);
    expect(sendBudget(20, 10, pacing)).toBe(0);
  });
});

import { buildAudience, isFullApplication, estimateSendingDays } from "./sms-audience";

describe("blast audience", () => {
  it("texts each valid number once and says why the rest are left out", () => {
    const r = buildAudience(
      [
        { id: "a", full_name: "Ada", phone: "(555) 234-5678" },
        { id: "b", full_name: "Bo", phone: "+1 555 234 5678" },
        { id: "c", full_name: "Cy", phone: null },
        { id: "d", full_name: "Di", phone: "12" },
        { id: "e", full_name: "Ed", phone: "555-987-6543" },
      ],
      new Set(["+15559876543"]),
    );
    expect(r.sendable).toEqual([{ leadId: "a", fullName: "Ada", phone: "+15552345678" }]);
    expect(r.skipped.map((s) => [s.leadId, s.reason])).toEqual([
      ["b", "duplicate number"],
      ["c", "no phone"],
      ["d", "invalid number"],
      ["e", "opted out"],
    ]);
  });
  it("a client with no lead behind them still gets the text", () => {
    const r = buildAudience([{ id: null, full_name: "Mo", phone: "555-234-5678" }], new Set());
    expect(r.sendable).toEqual([{ leadId: null, fullName: "Mo", phone: "+15552345678" }]);
  });
  it("counts only full applications", () => {
    expect(isFullApplication({ revenue: "$10k" }, false)).toBe(true);
    expect(isFullApplication({ revenue: "$10k" }, true)).toBe(false);
    expect(isFullApplication({}, false)).toBe(false);
    expect(isFullApplication(null, null)).toBe(false);
  });
  it("estimates days under the daily cap", () => {
    expect(estimateSendingDays(120, 50)).toBe(3);
    expect(estimateSendingDays(0, 50)).toBe(0);
  });
});
