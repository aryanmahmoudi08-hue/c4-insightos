import { describe, expect, it } from "vitest";
import { DISPLAY_TIMEZONES, timezoneChoices, timezoneLabel } from "./use-display-timezone";

describe("timezoneChoices", () => {
  it("offers the common zones as they are when the current one is among them", () => {
    expect(timezoneChoices("America/Chicago")).toEqual([...DISPLAY_TIMEZONES]);
  });

  it("adds a zone outside the list first, so the picker isn't blank", () => {
    const choices = timezoneChoices("America/Toronto");
    expect(choices[0]).toEqual({ value: "America/Toronto", label: "Toronto" });
    expect(choices).toHaveLength(DISPLAY_TIMEZONES.length + 1);
  });

  it("adds nothing for an empty zone", () => {
    expect(timezoneChoices("")).toEqual([...DISPLAY_TIMEZONES]);
  });
});

describe("timezoneLabel", () => {
  it("names the common zones and otherwise uses the city", () => {
    expect(timezoneLabel("America/New_York")).toBe("Eastern Time");
    expect(timezoneLabel("America/Argentina/Buenos_Aires")).toBe("Buenos Aires");
    expect(timezoneLabel("UTC")).toBe("UTC");
  });
});
