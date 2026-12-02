import { describe, expect, it } from "vitest";
import {
  defaultSegment,
  flagsFor,
  moveInOrder,
  nameProblem,
  outcomeOf,
  removedName,
} from "./crm-pipeline-editor";

describe("stage outcome", () => {
  it("round-trips through the won/lost flags", () => {
    for (const o of ["open", "won", "lost"] as const) expect(outcomeOf(flagsFor(o))).toBe(o);
  });
  it("puts finished stages in Closed out by default", () => {
    expect(defaultSegment("open")).toBe("in_play");
    expect(defaultSegment("won")).toBe("closed_out");
    expect(defaultSegment("lost")).toBe("closed_out");
  });
});

describe("names", () => {
  it("requires a name, caps its length and keeps it unique (any case)", () => {
    expect(nameProblem("  ", [])).toMatch(/name/);
    expect(nameProblem("x".repeat(61), [])).toMatch(/60/);
    expect(nameProblem("booked", ["Booked", "Closed"])).toMatch(/already/);
    expect(nameProblem("Confirmed", ["Booked"])).toBeNull();
  });
  it("frees a removed stage's name", () => {
    expect(removedName("No Show", new Date("2026-12-02T10:00:00Z"))).toBe(
      "No Show (removed 2026-12-02)",
    );
  });
});

describe("reordering", () => {
  it("swaps with the neighbour, and stops at the ends", () => {
    expect(moveInOrder(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(moveInOrder(["a", "b", "c"], "b", 1)).toEqual(["a", "c", "b"]);
    expect(moveInOrder(["a", "b", "c"], "a", -1)).toEqual(["a", "b", "c"]);
    expect(moveInOrder(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"]);
  });
});
