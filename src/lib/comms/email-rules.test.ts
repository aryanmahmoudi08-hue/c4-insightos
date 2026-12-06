import { describe, expect, it } from "vitest";
import {
  formatFrom,
  htmlToText,
  isHardBounce,
  nextEmailStatus,
  normalizeDomain,
  normalizeEmail,
  renderEmail,
  replySubject,
  stripQuotedReply,
  textToHtml,
  validLocalPart,
} from "./email-rules";

describe("addresses", () => {
  it("normalizes real addresses and refuses the rest", () => {
    expect(normalizeEmail("  Dana.Reed+vip@Gmail.com ")).toBe("dana.reed+vip@gmail.com");
    expect(normalizeEmail("dana@mail.brand.co.uk")).toBe("dana@mail.brand.co.uk");
    for (const bad of ["", "dana", "dana@", "@x.com", "dana@x", "da na@x.com", "a@b..com", null])
      expect(normalizeEmail(bad)).toBeNull();
  });

  it("cleans up a typed domain", () => {
    expect(normalizeDomain("https://Mail.YourBrand.com/")).toBe("mail.yourbrand.com");
    expect(normalizeDomain("mail.yourbrand.com.")).toBe("mail.yourbrand.com");
    expect(normalizeDomain("yourbrand")).toBeNull();
    expect(normalizeDomain("-bad.com")).toBeNull();
  });

  it("allows only a plain local part", () => {
    expect(validLocalPart("Team")).toBe("team");
    expect(validLocalPart("aryan.m")).toBe("aryan.m");
    expect(validLocalPart("a..b")).toBeNull();
    expect(validLocalPart("hi there")).toBeNull();
    expect(validLocalPart(".team")).toBeNull();
  });

  it("keeps a From name from breaking the header", () => {
    expect(formatFrom("Ascend Capital", "team@mail.x.com")).toBe(
      '"Ascend Capital" <team@mail.x.com>',
    );
    expect(formatFrom('Evil"\r\nBcc: <x>', "team@mail.x.com")).toBe(
      '"EvilBcc: x" <team@mail.x.com>',
    );
    expect(formatFrom("  ", "team@mail.x.com")).toBe("team@mail.x.com");
  });
});

describe("rendering", () => {
  it("escapes what the rep typed and links bare URLs", () => {
    const html = textToHtml("Hi <b>Dana</b>,\n\nBook here: https://cal.com/aryan.\nThanks");
    expect(html).toContain("Hi &lt;b&gt;Dana&lt;/b&gt;,");
    expect(html).toContain('<a href="https://cal.com/aryan">https://cal.com/aryan</a>.<br>Thanks');
    expect(html.match(/<p /g)).toHaveLength(2);
  });

  it("puts the unsubscribe link in both parts", () => {
    const { text, html } = renderEmail({
      body: "Hey Dana",
      unsubscribeUrl: "https://app.test/api/public/email-unsubscribe?m=1&t=abc",
    });
    expect(text).toMatch(/^Hey Dana\n\n--\n.*Unsubscribe: https:\/\/app\.test/);
    expect(html).toContain('href="https://app.test/api/public/email-unsubscribe?m=1&amp;t=abc"');
  });

  it("makes a reply subject once", () => {
    expect(replySubject("Your call")).toBe("Re: Your call");
    expect(replySubject("RE: Your call")).toBe("RE: Your call");
    expect(replySubject(null)).toBe("");
  });
});

describe("replies", () => {
  it("drops the quoted email under a reply", () => {
    expect(
      stripQuotedReply(
        "Sounds good, Thursday works.\n\nOn Mon, Dec 7, 2026 at 9:14 AM Aryan <team@mail.x.com> wrote:\n> Hey Dana",
      ),
    ).toBe("Sounds good, Thursday works.");
    expect(
      stripQuotedReply(
        "Yes\n\nOn Mon, Dec 7, 2026 at 9:14 AM Aryan\n<team@mail.x.com> wrote:\n> hi",
      ),
    ).toBe("Yes");
    expect(stripQuotedReply("Ok!\n-----Original Message-----\nFrom: x")).toBe("Ok!");
    expect(stripQuotedReply("> only quoted")).toBe("> only quoted");
  });

  it("reads an HTML-only reply", () => {
    expect(
      htmlToText("<div>Hi&nbsp;there</div><div>Thanks &amp; talk soon</div><style>p{}</style>"),
    ).toBe("Hi there\nThanks & talk soon");
  });
});

describe("status", () => {
  it("only moves forward, and a bounce is final", () => {
    expect(nextEmailStatus("sent", "delivered")).toBe("delivered");
    expect(nextEmailStatus("opened", "delivered")).toBe("opened");
    expect(nextEmailStatus("delivered", "bounced")).toBe("bounced");
    expect(nextEmailStatus("bounced", "opened")).toBe("bounced");
    expect(nextEmailStatus("sending", "sent")).toBe("sent");
  });

  it("treats only a permanent bounce as a dead address", () => {
    expect(isHardBounce({ type: "Permanent" })).toBe(true);
    expect(isHardBounce({ type: "Temporary" })).toBe(false);
    expect(isHardBounce(null)).toBe(false);
  });
});
