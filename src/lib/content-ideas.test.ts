import { describe, expect, it } from "vitest";
import {
  FUNNEL_STAGES,
  contentTypeLabel,
  ideaProblems,
  ideaRow,
  otherContentType,
  parseContentType,
  type ContentIdeaInput,
} from "./content-ideas";

const base: ContentIdeaInput = {
  title: "Why most resumes get ignored",
  funnel_stage: "TOF",
  content_type: "controversial",
  platform: "reel",
  script_mode: "hook_notes",
  hook: "Your resume isn't the problem.",
  body: "",
  cta: "",
  scheduled_date: "",
};

describe("FUNNEL_STAGES", () => {
  it("carries the team's own types for each stage", () => {
    const keys = (s: string) => FUNNEL_STAGES.find((f) => f.key === s)!.types.map((t) => t.key);
    expect(keys("TOF")).toEqual(
      expect.arrayContaining([
        "aspirational",
        "controversial",
        "relatable",
        "authentic",
        "thought_provoking",
      ]),
    );
    expect(keys("MOF")).toEqual(
      expect.arrayContaining([
        "educational",
        "authoritative",
        "insightful",
        "credible",
        "solution_oriented",
      ]),
    );
    expect(keys("BOF")).toEqual(
      expect.arrayContaining(["credibility", "proof", "objection_handling", "action"]),
    );
  });

  it("never reuses a type key across stages (Other is shared on purpose)", () => {
    const all = FUNNEL_STAGES.flatMap((f) => f.types.map((t) => t.key)).filter(
      (k) => k !== "other",
    );
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("ideaProblems", () => {
  it("accepts a hook-and-notes idea with no script", () => {
    expect(ideaProblems(base)).toEqual([]);
  });

  it("needs a title, a hook and a type from the chosen stage", () => {
    expect(ideaProblems({ ...base, title: " ", hook: "", content_type: "proof" })).toEqual([
      "Give the idea a title.",
      "Pick what kind of TOF content it is.",
      "Write the hook.",
    ]);
  });

  it("needs the script when the idea is fully scripted", () => {
    expect(ideaProblems({ ...base, script_mode: "full_script" })).toEqual([
      "Write the script, or switch to Hook + notes.",
    ]);
    expect(ideaProblems({ ...base, script_mode: "full_script", body: "Line one." })).toEqual([]);
  });

  it("refuses an unknown platform or a malformed date", () => {
    expect(ideaProblems({ ...base, platform: "myspace", scheduled_date: "12/20" })).toEqual([
      "Pick where it's posted.",
      "The date isn't a real date.",
    ]);
  });
});

describe("ideaRow", () => {
  it("trims text and stores blanks as null", () => {
    expect(ideaRow({ ...base, title: "  Hi  ", body: "  ", cta: " Apply " })).toMatchObject({
      title: "Hi",
      body: null,
      cta: "Apply",
      scheduled_date: null,
    });
  });

  it("keeps the date when there is one", () => {
    expect(ideaRow({ ...base, scheduled_date: "2026-12-20" }).scheduled_date).toBe("2026-12-20");
  });
});

describe("contentTypeLabel", () => {
  it("names a type, or nothing when there isn't one", () => {
    expect(contentTypeLabel("BOF", "objection_handling")).toBe("Objection pre-handling");
    expect(contentTypeLabel("TOF", null)).toBeNull();
    expect(contentTypeLabel(null, "educational")).toBe("Educational");
  });
});

describe("Other content kind", () => {
  it("is offered in every stage", () => {
    for (const s of FUNNEL_STAGES) expect(s.types.at(-1)?.label).toBe("Other");
  });

  it("saves with or without a description, tidied", () => {
    expect(ideaProblems({ ...base, content_type: "other" })).toEqual([]);
    expect(ideaProblems({ ...base, content_type: otherContentType("Q&A ") })).toEqual([]);
    expect(ideaRow({ ...base, content_type: "other:  Q&A  " }).content_type).toBe("other:Q&A");
    expect(ideaRow({ ...base, content_type: "other:   " }).content_type).toBe("other");
    expect(otherContentType("Day in ")).toBe("other:Day in ");
    expect(otherContentType("x".repeat(80))).toHaveLength("other:".length + 50);
  });

  it("shows what the person wrote, or Other", () => {
    expect(contentTypeLabel("TOF", "other:Day in the life")).toBe("Day in the life");
    expect(contentTypeLabel("MOF", "other")).toBe("Other");
    expect(parseContentType("other:Q&A")).toEqual({ key: "other", custom: "Q&A" });
    expect(parseContentType("proof")).toEqual({ key: "proof", custom: "" });
  });
});
