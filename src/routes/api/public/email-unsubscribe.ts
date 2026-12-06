/**
 * The unsubscribe link at the bottom of every email Ascend OS sends, and the
 * List-Unsubscribe header behind Gmail's and Apple Mail's own button.
 *
 *   GET   shows a page with an Unsubscribe button. A link alone never
 *         unsubscribes anyone, because mail scanners open links.
 *   POST  unsubscribes: the button above, or the mail app's one-click
 *         request (RFC 8058, body "List-Unsubscribe=One-Click").
 *
 * The link names the email it came in and a random token stored only on that
 * email, so nobody can unsubscribe an address they didn't receive mail at.
 */
import { createFileRoute } from "@tanstack/react-router";
import { escapeHtml } from "@/lib/comms/email-rules";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function page(title: string, body: string, status = 200) {
  return new Response(
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(title)}</title>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <style>
      body { font: 15px/1.5 system-ui, -apple-system, sans-serif; background: #fafafa; color: #111; display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 1.5rem; }
      .card { max-width: 26rem; width: 100%; text-align: center; padding: 2rem; }
      h1 { font-size: 1.25rem; margin: 0 0 0.5rem; }
      p { color: #4b5563; margin: 0 0 1.5rem; }
      button { padding: 0.55rem 1.1rem; border-radius: 0.375rem; font: inherit; cursor: pointer; border: 0; background: #111; color: #fff; }
    </style>
  </head>
  <body><div class="card">${body}</div></body>
</html>`,
    {
      status,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    },
  );
}

function params(request: Request) {
  const u = new URL(request.url);
  const m = u.searchParams.get("m") ?? "";
  const t = u.searchParams.get("t") ?? "";
  return UUID.test(m) && /^[A-Za-z0-9_-]{16,64}$/.test(t) ? { m, t } : null;
}

const broken = () =>
  page(
    "Link not recognised",
    `<h1>This link doesn't work</h1><p>Reply to the email and ask to be taken off the list, and they'll do it.</p>`,
    400,
  );

export const Route = createFileRoute("/api/public/email-unsubscribe")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const p = params(request);
        if (!p) return broken();
        const action = `/api/public/email-unsubscribe?m=${p.m}&t=${encodeURIComponent(p.t)}`;
        return page(
          "Unsubscribe",
          `<h1>Unsubscribe from these emails?</h1><p>You won't get any more email from this sender.</p>
<form method="post" action="${escapeHtml(action)}"><button type="submit">Unsubscribe</button></form>`,
        );
      },
      POST: async ({ request }) => {
        const p = params(request);
        if (!p) return broken();
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { unsubscribeFromLink } = await import("@/lib/comms/resend-webhook.server");
        const email = await unsubscribeFromLink(supabaseAdmin, p.m, p.t);
        if (!email) return broken();
        return page(
          "Unsubscribed",
          `<h1>You're unsubscribed</h1><p>${escapeHtml(email)} won't get any more email from this sender.</p>`,
        );
      },
    },
  },
});
