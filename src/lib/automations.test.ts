import { describe, expect, it } from "vitest";
import {
  RECIPE_INFO,
  beforeCallGraceMs,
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

describe("stepProblems", () => {
  it("accepts the standard steps", () => {
    expect(stepProblems(RECIPE_INFO.call_reminders.defaultSteps)).toEqual([]);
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
