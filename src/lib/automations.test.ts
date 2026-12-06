import { describe, expect, it } from "vitest";
import {
  RECIPES,
  RECIPE_INFO,
  beforeCallGraceMs,
  formatAmount,
  callVars,
  fieldsIn,
  isConfirmReply,
  renderTemplate,
  stepDecision,
  stepProblems,
  whenLabel,
  type Step,
} from "./automations";

const H = 3600_000;
const at = (iso: string) => new Date(iso);

describe("renderTemplate", () => {
  it("fills known fields and reports the empty ones", () => {
    const r = renderTemplate("Hi {first_name}, see {closer_name} at {call_time}", {
      first_name: "Dana",
      closer_name: "  ",
      call_time: null,
    });
    expect(r.text).toBe("Hi Dana, see {closer_name} at {call_time}");
    expect(r.missing).toEqual(["closer_name", "call_time"]);
  });
  it("tolerates spacing and case inside braces", () => {
    expect(renderTemplate("{ First_Name }!", { first_name: "Sam" }).text).toBe("Sam!");
  });
  it("lists each field once", () => {
    expect(fieldsIn("{a} {b} {a}")).toEqual(["a", "b"]);
  });
});

describe("callVars", () => {
  it("formats the call in the workspace's time zone", () => {
    const v = callVars({
      leadName: "Dana  Reed",
      businessName: "Brand",
      closerName: "Alex",
      meetingLink: "https://zoom.test/1",
      scheduledFor: "2026-12-10T19:00:00Z",
      timeZone: "America/New_York",
    });
    expect(v.first_name).toBe("Dana");
    expect(v.call_day).toBe("Thursday, Dec 10");
    expect(v.call_time).toBe("2:00 PM EST");
  });
  it("leaves the time missing without a time zone rather than guessing", () => {
    const v = callVars({
      leadName: null,
      businessName: null,
      closerName: null,
      meetingLink: null,
      scheduledFor: "2026-12-10T19:00:00Z",
      timeZone: null,
    });
    expect(v.call_day).toBeNull();
    expect(v.call_time).toBeNull();
    expect(v.first_name).toBeNull();
  });
});

describe("stepDecision", () => {
  const callAt = "2026-12-10T19:00:00Z";
  const enabledAt = "2026-12-01T00:00:00Z";
  const dayBefore = { when: { kind: "before_call", minutes: 1440 } } as const;
  const hourBefore = { when: { kind: "before_call", minutes: 60 } } as const;
  const onBook = { when: { kind: "on_trigger" } } as const;

  it("sends on booking, but not for calls booked before it was turned on", () => {
    const triggerAt = "2026-12-05T10:00:00Z";
    expect(
      stepDecision(onBook, { now: at("2026-12-05T10:01:00Z"), triggerAt, callAt, enabledAt }),
    ).toEqual({ do: "send" });
    expect(
      stepDecision(onBook, {
        now: at("2026-12-05T10:01:00Z"),
        triggerAt,
        callAt,
        enabledAt: "2026-12-06T00:00:00Z",
        beforeOnReason: "Booked before this automation was turned on.",
      }),
    ).toMatchObject({ do: "skip", reason: "Booked before this automation was turned on." });
  });

  it("never sends a booking email hours late", () => {
    expect(
      stepDecision(onBook, {
        now: at("2026-12-05T13:00:00Z"),
        triggerAt: "2026-12-05T10:00:00Z",
        callAt,
        enabledAt,
      }),
    ).toMatchObject({ do: "skip", reason: "Too late to send." });
  });

  it("waits, then sends inside the grace window, then skips", () => {
    const ctx = { triggerAt: "2026-12-01T10:00:00Z", callAt, enabledAt };
    expect(stepDecision(dayBefore, { ...ctx, now: at("2026-12-09T18:00:00Z") })).toEqual({
      do: "wait",
    });
    expect(stepDecision(dayBefore, { ...ctx, now: at("2026-12-09T19:30:00Z") })).toEqual({
      do: "send",
    });
    expect(stepDecision(dayBefore, { ...ctx, now: at("2026-12-09T20:30:00Z") })).toMatchObject({
      do: "skip",
      reason: "Too late to send.",
    });
    // An hour-before reminder only gets 15 minutes.
    expect(stepDecision(hourBefore, { ...ctx, now: at("2026-12-10T18:10:00Z") })).toEqual({
      do: "send",
    });
    expect(stepDecision(hourBefore, { ...ctx, now: at("2026-12-10T18:20:00Z") })).toMatchObject({
      do: "skip",
    });
  });

  it("says when a call was booked after the reminder's moment", () => {
    expect(
      stepDecision(dayBefore, {
        now: at("2026-12-10T12:00:00Z"),
        triggerAt: "2026-12-10T11:00:00Z",
        callAt,
        enabledAt,
      }),
    ).toMatchObject({ do: "skip", reason: "Booked after this reminder's time." });
  });

  it("skips everything once the call has started", () => {
    expect(
      stepDecision(onBook, {
        now: at(callAt),
        triggerAt: "2026-12-10T18:59:00Z",
        callAt,
        enabledAt,
      }),
    ).toMatchObject({ do: "skip", reason: "The call had already started." });
  });

  it("grace is a quarter of the lead time, between 5 and 60 minutes", () => {
    expect(beforeCallGraceMs(10)).toBe(5 * 60_000);
    expect(beforeCallGraceMs(60)).toBe(15 * 60_000);
    expect(beforeCallGraceMs(1440)).toBe(H);
  });
});

describe("stepDecision after the trigger (no call)", () => {
  const applied = "2027-01-10T15:00:00Z";
  const ctx = { triggerAt: applied, enabledAt: "2027-01-01T00:00:00Z" };
  const inAnHour = { when: { kind: "after_trigger", minutes: 60 } } as const;

  it("waits, sends inside a quarter of the delay, then skips", () => {
    expect(stepDecision(inAnHour, { ...ctx, now: at("2027-01-10T15:59:00Z") })).toEqual({
      do: "wait",
    });
    expect(stepDecision(inAnHour, { ...ctx, now: at("2027-01-10T16:10:00Z") })).toEqual({
      do: "send",
    });
    expect(stepDecision(inAnHour, { ...ctx, now: at("2027-01-10T16:20:00Z") })).toMatchObject({
      do: "skip",
      reason: "Too late to send.",
    });
  });

  it("never fires for something that happened before it was turned on", () => {
    expect(
      stepDecision(inAnHour, {
        ...ctx,
        enabledAt: "2027-01-10T15:30:00Z",
        now: at("2027-01-10T16:01:00Z"),
      }),
    ).toMatchObject({ do: "skip", reason: "Happened before this automation was turned on." });
  });

  it("a before-the-call step without a call is skipped, not guessed", () => {
    expect(
      stepDecision(
        { when: { kind: "before_call", minutes: 60 } },
        { ...ctx, now: at("2027-01-10T16:00:00Z") },
      ),
    ).toMatchObject({ do: "skip", reason: "There's no call to time it by." });
  });
});

describe("formatAmount", () => {
  it("drops cents only when there are none", () => {
    expect(formatAmount(125_000, "usd")).toBe("$1,250");
    expect(formatAmount(9_950, "USD")).toBe("$99.50");
    expect(formatAmount(50_000, "EUR")).toBe("€500");
  });
  it("leaves it empty rather than guess", () => {
    expect(formatAmount(null, "USD")).toBeNull();
    expect(formatAmount(100, "NOT A CODE")).toBeNull();
  });
});

describe("stepProblems", () => {
  it.each(RECIPES)("accepts the standard %s steps", (r) => {
    expect(stepProblems(RECIPE_INFO[r].defaultSteps, r)).toEqual([]);
  });
  it.each(RECIPES)("puts no link in a standard %s text", (r) => {
    // Sendblue's first-text rule skips a text with a link to anyone who
    // hasn't replied yet, so a default text with one would rarely send.
    for (const s of RECIPE_INFO[r].defaultSteps.filter((x) => x.channel === "sms"))
      expect(s.body, s.id).not.toMatch(/\{(booking_link|call_link)\}|https?:\/\//);
  });
  it("gives the no-show recipe no call timing but the closer's name", () => {
    expect(RECIPE_INFO.no_show.hasCall).toBe(false);
    expect(RECIPE_INFO.no_show.fields).toContain("closer_name");
    expect(RECIPE_INFO.no_show.fields).not.toContain("call_time");
  });
  it("keeps each recipe to its own timing and fields", () => {
    const steps: Step[] = [
      { id: "a", channel: "sms", when: { kind: "before_call", minutes: 60 }, body: "Hi" },
      {
        id: "b",
        channel: "sms",
        when: { kind: "after_trigger", minutes: 60 },
        body: "{call_link}",
      },
    ];
    expect(stepProblems(steps, "payment_failed")).toEqual([
      "Step 1: there's no call to time it by.",
      "Step 2: {call_link} isn't available in Payment failed.",
    ]);
    expect(
      stepProblems(
        [{ id: "c", channel: "sms", when: { kind: "after_trigger", minutes: 1 }, body: "x" }],
        "welcome",
      ),
    ).toEqual(["Step 1: between 5 minutes and 7 days after."]);
  });
  it("names what's wrong", () => {
    const steps: Step[] = [
      { id: "a", channel: "email", when: { kind: "on_trigger" }, body: "Hi" },
      { id: "a", channel: "sms", when: { kind: "before_call", minutes: 2 }, body: "{nope}" },
    ];
    expect(stepProblems(steps)).toEqual([
      "Step 1: add a subject.",
      "Step 2: duplicate id.",
      "Step 2: between 5 minutes and 7 days before the call.",
      "Step 2: there's no {nope} field.",
    ]);
  });
});

describe("whenLabel", () => {
  it("reads naturally", () => {
    expect(whenLabel({ kind: "on_trigger" })).toBe("When booked");
    expect(whenLabel({ kind: "before_call", minutes: 1440 })).toBe("1 day before");
    expect(whenLabel({ kind: "before_call", minutes: 120 })).toBe("2 hours before");
    expect(whenLabel({ kind: "before_call", minutes: 30 })).toBe("30 minutes before");
    expect(whenLabel({ kind: "after_trigger", minutes: 1440 })).toBe("1 day after");
    expect(whenLabel({ kind: "on_trigger" }, "When they apply")).toBe("When they apply");
  });
});

describe("isConfirmReply", () => {
  it.each(["C", " c ", "Confirm", "confirmed!", "Yes.", "yep"])("%s confirms", (b) =>
    expect(isConfirmReply(b)).toBe(true),
  );
  it.each(["can we move it?", "cancel", "no", "", null])("%s doesn't", (b) =>
    expect(isConfirmReply(b)).toBe(false),
  );
});
