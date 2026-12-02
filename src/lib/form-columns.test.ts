import { describe, expect, it } from "vitest";
import {
  answerFor,
  cleanTitle,
  definitionFields,
  formColumns,
  isContactQuestion,
} from "./form-columns";

const def = definitionFields({
  fields: [
    { id: "a1", ref: "first_name", title: "First name", type: "short_text" },
    { id: "a2", ref: "email", title: "Email", type: "email" },
    { id: "a3", ref: "r-income", title: "What's your monthly *income*?", type: "multiple_choice" },
    { id: "a4", ref: "r-goal", title: "Your goal, {{field:a1}}?", type: "long_text" },
    { id: "a5", ref: "intro", title: "Thanks!", type: "statement" },
  ],
});

describe("form columns", () => {
  it("takes the form's questions in order and drops contact and statement fields", () => {
    const cols = formColumns([def], []);
    expect(cols.map((c) => c.title)).toEqual(["What's your monthly income?", "Your goal, …?"]);
  });

  it("reads answers stored by title, and by ref for leads from before titles were stored", () => {
    const cols = formColumns([def], []);
    const newer = {
      application_data: { answers_by_title: { "What's your monthly *income*?": "$5k" } },
    };
    const older = { application_data: { raw_answers: { "r-income": "$10k" } } };
    expect(answerFor(newer, cols[0])).toBe("$5k");
    expect(answerFor(older, cols[0])).toBe("$10k");
    expect(answerFor({ application_data: null }, cols[0])).toBe("");
  });

  it("keeps questions that were removed from the form but still have answers", () => {
    const leads = [
      { application_data: { answers_by_title: { "Old question": "yes", Email: "x@y.z" } } },
    ];
    const cols = formColumns([def], leads);
    expect(cols.map((c) => c.title)).toContain("Old question");
    expect(cols.map((c) => c.title)).not.toContain("Email");
  });

  it("merges the same question from two forms into one column", () => {
    const other = [{ id: "b1", ref: "inc2", title: "What's your monthly *income*?" }];
    const cols = formColumns([def, other], []);
    expect(cols.filter((c) => c.title.startsWith("What's")).length).toBe(1);
    expect(answerFor({ application_data: { raw_answers: { inc2: "x" } } }, cols[0])).toBe("x");
  });

  it("recognises contact questions by wording", () => {
    expect(isContactQuestion({ title: "What's your name?" })).toBe(true);
    expect(isContactQuestion({ title: "Instagram handle" })).toBe(true);
    expect(isContactQuestion({ title: "What's your goal?" })).toBe(false);
    expect(cleanTitle("**Bold** {{hidden:x}} q")).toBe("Bold … q");
  });
});
