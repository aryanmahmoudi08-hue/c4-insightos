import { aiConfigured, askJson } from "./ai.server";
// Server-only helper: classify a transcript into hook / angle / funnel_stage
// via Claude. Returns null on any failure so callers can fall back.

export type ContentClassification = {
  hook: string;
  angle: string;
  funnel_stage: string;
  rationale: string;
};

const ANGLES = [
  "authority",
  "proof",
  "educational",
  "origin_story",
  "identity",
  "lifestyle",
  "controversial",
  "other",
] as const;
const STAGES = ["TOF", "MOF", "BOF"] as const;
export type AngleEnum = (typeof ANGLES)[number];

export async function classifyTranscript(input: {
  transcript: string;
  hook?: string | null;
  title?: string | null;
}): Promise<ContentClassification | null> {
  if (!aiConfigured() || !input.transcript?.trim()) return null;

  const sys = `You analyze short-form video content (Reels/Shorts/TikTok). Given the transcript, identify:
- hook: the literal first 3 seconds of spoken words (verbatim, short)
- angle: one of ${ANGLES.join(", ")}
- funnel_stage: one of TOF (awareness/broad), MOF (consideration/teaching), BOF (conversion/offer/CTA)
Return it in the required JSON shape.`;

  const userMsg = `Title: ${input.title ?? "(none)"}\nExisting hook field: ${input.hook ?? "(none)"}\n\nTranscript:\n${input.transcript}`;

  try {
    return await askJson<ContentClassification>({
      system: sys,
      user: userMsg,
      effort: "low",
      schema: {
        type: "object",
        properties: {
          hook: { type: "string" },
          angle: { type: "string", enum: [...ANGLES] },
          funnel_stage: { type: "string", enum: [...STAGES] },
          rationale: { type: "string" },
        },
        required: ["hook", "angle", "funnel_stage", "rationale"],
        additionalProperties: false,
      },
    });
  } catch (e) {
    console.error("classifyTranscript: Claude error", e);
    return null;
  }
}
