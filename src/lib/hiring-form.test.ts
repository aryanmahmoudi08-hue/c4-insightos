import { describe, expect, it } from "vitest";
import {
  answerOf,
  answersTo,
  applicantFromSubmission,
  parseHiringSubmission,
  questionsOf,
} from "./hiring-form";

describe("hiring form", () => {
  it("reads a Google Form submission and picks out the applicant", () => {
    const s = parseHiringSubmission({
      submission_id: "abc",
      responses: {
        "Full name": "Maya Chen",
        "Email address": "maya@x.com",
        "Phone number": "+1 555 0100",
        "Which role are you applying for?": "High-ticket closer",
        "Where are you based?": "Europe (Lisbon)",
        "Years of sales experience": "4 years",
        "Record a Loom intro": "here https://www.loom.com/share/abc123DEF ok",
        "What tools do you use?": ["Close", "GHL"],
        "Empty one": "",
      },
    })!;
    expect(s.submissionId).toBe("google:abc");
    expect(s.answers["What tools do you use?"]).toBe("Close, GHL");
    expect(s.answers["Empty one"]).toBeUndefined();
    expect(applicantFromSubmission(s)).toEqual({
      full_name: "Maya Chen",
      email: "maya@x.com",
      phone: "+1 555 0100",
      role_applied: "closer",
      region: "Europe",
      loom_url: "https://www.loom.com/share/abc123DEF",
      years_experience: 4,
    });
  });

  it("reads a Typeform webhook, using question types for email and phone", () => {
    const s = parseHiringSubmission({
      form_response: {
        token: "tok1",
        answers: [
          { type: "text", text: "Leo", field: { id: "1", ref: "a", title: "First name" } },
          { type: "text", text: "Park", field: { id: "2", ref: "b", title: "Last name" } },
          { type: "email", email: "leo@p.co", field: { id: "3", ref: "c", title: "Best contact" } },
          {
            type: "choice",
            choice: { label: "Appointment setter" },
            field: { id: "4", ref: "d", title: "Position" },
          },
        ],
      },
    })!;
    expect(s.source).toBe("typeform");
    const a = applicantFromSubmission(s);
    expect(a).toMatchObject({ full_name: "Leo Park", email: "leo@p.co", role_applied: "setter" });
  });

  it("still makes an applicant from a form with no name question", () => {
    const s = parseHiringSubmission({ responses: { "Why sales?": "money" } })!;
    expect(applicantFromSubmission(s).full_name).toBe("Unnamed applicant");
    expect(parseHiringSubmission({ nope: 1 })).toBeNull();
  });

  it("lists questions and answers for filtering", () => {
    const rows = [
      { responses: { Role: "Closer", Hours: "Full-time", _id: "x" } },
      { responses: { Role: "Setter", Hours: "Full-time" } },
      { responses: { Role: "Closer" } },
    ];
    expect(questionsOf(rows)).toEqual(["Role", "Hours"]);
    expect(answersTo(rows, "Role")).toEqual(["Closer", "Setter"]);
    expect(answerOf(rows[0], "Hours")).toBe("Full-time");
  });
});
