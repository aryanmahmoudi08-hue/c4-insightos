import { describe, expect, it } from "vitest";
import { FOLD_AFTER, buildConversation, hasReplied, type ConvMessage } from "./conversation";
import type { JourneyStep } from "./lead-journey";

const tz = "America/New_York";
const step = (at: string, title: string): JourneyStep => ({ at, kind: "event", title });
const text = (
  id: string,
  at: string,
  direction: "inbound" | "outbound" = "outbound",
): ConvMessage => ({
  kind: "text",
  id,
  at,
  direction,
  body: id,
  status: "sent",
  service: null,
  author: null,
  blast: null,
  automation: null,
});

describe("buildConversation", () => {
  it("puts journey steps and messages in one thread, oldest first, with day breaks", () => {
    const items = buildConversation(
      [step("2026-11-25T15:09:00Z", "Applied"), step("2026-11-26T14:40:00Z", "Booked a call")],
      [text("hey", "2026-11-25T15:15:00Z"), text("yes!", "2026-11-25T15:21:00Z", "inbound")],
      { timeZone: tz },
    );
    expect(items.map((i) => i.type)).toEqual(["day", "step", "message", "message", "day", "step"]);
    expect(items[0]).toMatchObject({ type: "day", day: "2026-11-25" });
  });

  it("puts a step before a message sent at the same instant", () => {
    const at = "2026-11-25T15:09:00Z";
    const items = buildConversation([step(at, "Applied")], [text("auto", at)], { timeZone: tz });
    expect(items.slice(1).map((i) => i.type)).toEqual(["step", "message"]);
  });

  it("folds more than three steps in a row on one day, but not three", () => {
    const four = [0, 1, 2, 3].map((i) => step(`2026-11-25T15:0${i}:00Z`, `s${i}`));
    const folded = buildConversation(four, [], { timeZone: tz });
    expect(folded.map((i) => i.type)).toEqual(["day", "fold"]);
    expect(folded[1]).toMatchObject({ type: "fold" });
    expect((folded[1] as { steps: JourneyStep[] }).steps).toHaveLength(4);

    const three = buildConversation(four.slice(0, FOLD_AFTER), [], { timeZone: tz });
    expect(three.map((i) => i.type)).toEqual(["day", "step", "step", "step"]);
  });

  it("a message between steps breaks the run, so nothing folds", () => {
    const steps = [0, 1, 2, 3].map((i) => step(`2026-11-25T15:0${i}:00Z`, `s${i}`));
    const items = buildConversation(steps, [text("m", "2026-11-25T15:01:30Z")], { timeZone: tz });
    expect(items.filter((i) => i.type === "fold")).toHaveLength(0);
  });

  it("filters to messages or journey only", () => {
    const s = [step("2026-11-25T15:09:00Z", "Applied")];
    const m = [text("hi", "2026-11-25T15:10:00Z")];
    expect(buildConversation(s, m, { timeZone: tz, show: "messages" }).map((i) => i.type)).toEqual([
      "day",
      "message",
    ]);
    expect(buildConversation(s, m, { timeZone: tz, show: "journey" }).map((i) => i.type)).toEqual([
      "day",
      "step",
    ]);
  });

  it("days follow the given time zone, not UTC", () => {
    // 02:00 UTC on the 26th is still the evening of the 25th in New York.
    const items = buildConversation([], [text("late", "2026-11-26T02:00:00Z")], { timeZone: tz });
    expect(items[0]).toMatchObject({ day: "2026-11-25" });
  });
});

describe("hasReplied", () => {
  it("is true once they've texted back", () => {
    expect(hasReplied([text("a", "2026-11-25T15:00:00Z")])).toBe(false);
    expect(hasReplied([text("b", "2026-11-25T15:00:00Z", "inbound")])).toBe(true);
    const emailReply: ConvMessage = {
      kind: "email",
      id: "e",
      at: "2026-11-25T15:00:00Z",
      direction: "inbound",
      subject: "Re: hi",
      body: "Sure",
      status: "received",
      error: null,
      author: null,
      automation: null,
    };
    // An email reply doesn't lift the first-text rules: those are about texting.
    expect(hasReplied([text("a", "2026-11-25T14:00:00Z"), emailReply])).toBe(false);
  });
});
