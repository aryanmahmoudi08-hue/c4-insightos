import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { applicantFromSubmission, parseHiringSubmission } from "@/lib/hiring-form";

/**
 * Applicants from a hiring form. Typeform posts its webhook here; a Google
 * Form posts through the Apps Script on the Hiring page. The workspace is
 * found by the secret token in the URL, which can only create applicants.
 */
export const Route = createFileRoute("/api/public/hiring-form")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const token = new URL(request.url).searchParams.get("token") ?? "";
        if (!/^[0-9a-f]{48}$/.test(token))
          return Response.json({ error: "Missing or malformed token" }, { status: 401 });

        const { data: org, error: orgErr } = await supabaseAdmin
          .from("organizations")
          .select("id")
          .eq("settings->>hiring_form_token", token)
          .maybeSingle();
        if (orgErr) return Response.json({ error: "Lookup failed" }, { status: 500 });
        if (!org) return Response.json({ error: "Unknown token" }, { status: 401 });

        const text = await request.text();
        if (text.length > 256_000) return Response.json({ error: "Too large" }, { status: 413 });
        let body: unknown;
        try {
          body = JSON.parse(text);
        } catch {
          return Response.json({ error: "Body must be JSON" }, { status: 400 });
        }
        const submission = parseHiringSubmission(body);
        if (!submission || !Object.keys(submission.answers).length)
          return Response.json({ error: "No answers in the submission" }, { status: 400 });

        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- responses is jsonb
        const db = supabaseAdmin as any;
        if (submission.submissionId) {
          // Typeform retries a webhook until it gets a 2xx; don't make the
          // same person twice.
          const { data: dup } = await db
            .from("hiring_applicants")
            .select("id")
            .eq("org_id", org.id)
            .eq("responses->>_submission_id", submission.submissionId)
            .limit(1);
          if (dup?.length) return Response.json({ ok: true, duplicate: true });
        }

        const draft = applicantFromSubmission(submission);
        const { error } = await db.from("hiring_applicants").insert({
          org_id: org.id,
          ...draft,
          source: submission.source,
          stage: "applied",
          responses: {
            ...submission.answers,
            ...(submission.submissionId ? { _submission_id: submission.submissionId } : {}),
          },
        });
        if (error) {
          console.error("[hiring-form] insert", error);
          return Response.json({ error: "Couldn't save the applicant" }, { status: 500 });
        }
        return Response.json({ ok: true });
      },
    },
  },
});
