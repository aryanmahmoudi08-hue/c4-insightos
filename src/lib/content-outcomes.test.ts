import { describe, expect, it } from "vitest";
import { contentOutcomes } from "./content-outcomes";

describe("closes and cash per content piece", () => {
  it("follows lead → closed call → cash, per post", () => {
    const out = contentOutcomes(
      [
        { id: "l1", source_content_id: "post-a" },
        { id: "l2", source_content_id: "post-a" },
        { id: "l3", source_content_id: "post-b" },
        { id: "l4", source_content_id: null },
      ],
      [
        { lead_id: "l1", cashUsdCents: 300_00 },
        { lead_id: "l3", cashUsdCents: 1_000_00 },
        { lead_id: "l4", cashUsdCents: 9_999_00 }, // untracked lead: no post gets it
        { lead_id: null, cashUsdCents: 50_00 },
      ],
    );
    expect(out).toEqual({
      "post-a": { leads: 2, closes: 1, cashCents: 300_00 },
      "post-b": { leads: 1, closes: 1, cashCents: 1_000_00 },
    });
  });

  it("a post whose leads haven't closed shows zero, not nothing", () => {
    expect(contentOutcomes([{ id: "l1", source_content_id: "p" }], [])).toEqual({
      p: { leads: 1, closes: 0, cashCents: 0 },
    });
  });
});
