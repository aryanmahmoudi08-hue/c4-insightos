import { describe, expect, it } from "vitest";
import {
  activeQuestions,
  answeredCount,
  BUILT_IN_QUESTIONS,
  defaultQuestions,
  keyForTitle,
  mergeFormQuestions,
  otherAnswers,
  parseOnboardingSubmission,
  taggedQuestions,
} from "./onboarding-questions";

describe("defaults", () => {
  it("are the built-in intake with its red and green questions", () => {
    const qs = defaultQuestions();
    expect(qs).toHaveLength(BUILT_IN_QUESTIONS.length);
    const { bottleneck, doubleDown } = taggedQuestions(qs);
    expect(bottleneck.map((q) => q.key)).toEqual(["objections_before", "join_sooner", "fear"]);
    expect(doubleDown.map((q) => q.key)).toEqual([
      "first_touchpoint",
      "pivotal_moment",
      "beliefs_shifted",
      "content_type_helped",
    ]);
  });

  it("apply when nothing (or nothing valid) is saved", () => {
    expect(activeQuestions(null)).toEqual(defaultQuestions());
    expect(activeQuestions([])).toEqual(defaultQuestions());
    expect(activeQuestions([{ nope: 1 }])).toEqual(defaultQuestions());
    const saved = [{ key: "Why now?", label: "Why now?", signal: "bottleneck" }];
    expect(activeQuestions(saved)).toEqual(saved);
  });
});

describe("keyForTitle", () => {
  it("gives a form question that matches a built-in the built-in key", () => {
    expect(keyForTitle("what was the moment you decided I have to work with them")).toBe(
      "pivotal_moment",
    );
  });
  it("keys anything else by its wording", () => {
    expect(keyForTitle("  What's your why?  ")).toBe("What's your why?");
  });
});

describe("mergeFormQuestions", () => {
  it("makes the form's questions the list when none is saved", () => {
    const { questions, added } = mergeFormQuestions(null, [
      "What's your why?",
      "What hesitations or doubts almost stopped you from joining?",
    ]);
    expect(added).toBe(2);
    expect(questions).toEqual([
      {
        key: "What's your why?",
        label: "What's your why?",
        signal: null,
        type: "long",
        fromForm: true,
      },
      expect.objectContaining({ key: "objections_before", signal: "bottleneck", fromForm: true }),
    ]);
  });

  it("only appends new questions and never re-tags or removes", () => {
    const saved = [
      { key: "What's your why?", label: "Why", signal: "double_down" as const },
      { key: "Old question", label: "Old question", signal: null },
    ];
    const { questions, added } = mergeFormQuestions(saved, ["What's your why?", "Budget?", ""]);
    expect(added).toBe(1);
    expect(questions.map((q) => q.key)).toEqual(["What's your why?", "Old question", "Budget?"]);
    expect(questions[0]).toEqual(saved[0]);
  });
});

describe("otherAnswers", () => {
  it("lists answers no visible question covers, with built-in wording", () => {
    const qs = [
      { key: "a", label: "A", signal: null },
      { key: "b", label: "B", signal: null, hidden: true },
    ];
    expect(
      otherAnswers({ a: "1", b: "2", fear: "3", _submission_id: "x", empty: " " }, qs),
    ).toEqual([
      { key: "b", label: "b", value: "2" },
      { key: "fear", label: "What's your biggest fear about this not working?", value: "3" },
    ]);
  });
});

it("answeredCount ignores blanks and bookkeeping", () => {
  expect(answeredCount({ a: "x", b: "", c: "  ", _submission_id: "t" })).toBe(1);
  expect(answeredCount(null)).toBe(0);
});

describe("parseOnboardingSubmission", () => {
  it("reads a Typeform delivery: every question, answers by question, email", () => {
    const s = parseOnboardingSubmission({
      event_type: "form_response",
      form_response: {
        token: "tok1",
        definition: {
          fields: [
            { id: "f0", ref: "intro", type: "statement", title: "Welcome!" },
            { id: "f1", ref: "r1", type: "short_text", title: "What's your why?" },
            {
              id: "f2",
              ref: "r2",
              type: "long_text",
              title: "What could we have done to make you join 30 days sooner?",
            },
            { id: "f3", ref: "r3", type: "email", title: "Email" },
            { id: "f4", ref: "r4", type: "short_text", title: "Skipped one" },
          ],
        },
        answers: [
          { type: "text", text: "Freedom", field: { id: "f1", ref: "r1", type: "short_text" } },
          { type: "text", text: "Nothing", field: { id: "f2", ref: "r2", type: "long_text" } },
          { type: "email", email: "mia@example.com", field: { id: "f3", ref: "r3" } },
        ],
      },
    });
    expect(s).toEqual({
      answers: { "What's your why?": "Freedom", join_sooner: "Nothing", Email: "mia@example.com" },
      questionTitles: [
        "What's your why?",
        "What could we have done to make you join 30 days sooner?",
        "Email",
        "Skipped one",
      ],
      email: "mia@example.com",
      submissionId: "typeform:tok1",
      source: "typeform",
      partial: false,
    });
  });

  it("flags a Typeform partial delivery", () => {
    const s = parseOnboardingSubmission({
      event_type: "form_response_partial",
      form_response: { token: "t", answers: [] },
    });
    expect(s?.partial).toBe(true);
  });

  it("reads the Google Form script's submission", () => {
    const s = parseOnboardingSubmission({
      source: "google_form",
      submission_id: "abc",
      email: "mia@example.com",
      questions: ["What's your why?", "Which content type helped most?", "Never answered"],
      responses: {
        "What's your why?": "Freedom",
        "Which content type helped most?": ["Reels", "DMs"],
      },
    });
    expect(s).toEqual({
      answers: { "What's your why?": "Freedom", content_type_helped: "Reels, DMs" },
      questionTitles: ["What's your why?", "Which content type helped most?", "Never answered"],
      email: "mia@example.com",
      submissionId: "google_form:abc",
      source: "google_form",
      partial: false,
    });
  });

  it("accepts the script's question-list-only sync", () => {
    const s = parseOnboardingSubmission({ source: "google_form", questions: ["Q1", "Q2"] });
    expect(s?.answers).toEqual({});
    expect(s?.questionTitles).toEqual(["Q1", "Q2"]);
  });

  it("refuses bodies with nothing in them", () => {
    expect(parseOnboardingSubmission(null)).toBeNull();
    expect(parseOnboardingSubmission({ hello: 1 })).toBeNull();
  });
});
