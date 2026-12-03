import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { parseOnboardingSubmission } from "@/lib/onboarding-questions";
import { recordOnboardingSubmission } from "@/lib/onboarding-form.server";

/**
 * Mentee onboarding intakes from a connected form. Typeform posts its webhook
 * here; a Google Form posts through the Apps Script on the Onboarding page.
 * The workspace is found by the secret token in the URL, which can only add
 * intakes and the form's questions.
 */
export const Route = createFileRoute("/api/public/onboarding-form")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const token = new URL(request.url).searchParams.get("token") ?? "";
        if (!/^[0-9a-f]{48}$/.test(token))
          return Response.json({ error: "Missing or malformed token" }, { status: 401 });

        const { data: org, error: orgErr } = await supabaseAdmin
          .from("organizations")
          .select("id")
          .eq("settings->>onboarding_form_token", token)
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
        const submission = parseOnboardingSubmission(body);
        if (!submission)
          return Response.json(
            { error: "No questions or answers in the submission" },
            { status: 400 },
          );

        try {
          return Response.json(await recordOnboardingSubmission(org.id, submission));
        } catch (e) {
          console.error("[onboarding-form]", e);
          return Response.json({ error: "Couldn't save the intake" }, { status: 500 });
        }
      },
    },
  },
});
