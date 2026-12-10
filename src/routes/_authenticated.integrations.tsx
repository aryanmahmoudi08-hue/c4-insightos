import { hasProcessorMark, ProcessorMark } from "@/components/processor-logo";
import { createFileRoute } from "@tanstack/react-router";
import { CommsSetupPanel } from "@/components/comms-setup-panel";
import { EmailSetupPanel } from "@/components/email-setup-panel";
import { KitSetupPanel } from "@/components/kit-setup-panel";
import { ContentChannelsPanel } from "@/components/content-dash/content-channels-panel";
import { useEffect, useState, type CSSProperties } from "react";
import {
  CalendarDays,
  CreditCard,
  FileText,
  Link2,
  MessageSquare,
  Megaphone,
  Plug,
  PlugZap,
  Send,
  ShieldCheck,
  Video,
  Wallet,
  Webhook,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { TopBar } from "@/components/app-sidebar";
import {
  ConnectorCard,
  CopyField,
  IngestEndpointCard,
  MetaConnectorCard,
  useConnections,
} from "@/components/connections-panel";
import { SlimHeader } from "@/components/slim-header";
import { useCurrentOrg } from "@/hooks/use-auth";
import { useRole } from "@/hooks/use-role";
import {
  ALL_INTEGRATIONS,
  INTEGRATION_GROUPS,
  KIND_LABEL,
  type Integration,
  type IntegrationKind,
} from "@/lib/integrations";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/integrations")({
  component: IntegrationsPage,
  // ?connect=<integration id> — arrived from a card's Connect button.
  validateSearch: (s: Record<string, unknown>): { connect?: string } =>
    typeof s.connect === "string" ? { connect: s.connect } : {},
  head: () => ({
    meta: [
      { title: "Integrations | AscendOS" },
      {
        name: "description",
        content:
          "Every outside system AscendOS reads from or writes to — what it feeds, where it lands, and how it is connected.",
      },
    ],
  }),
});

/** A glyph per system. Payment processors use their real marks
 *  (components/processor-logo.tsx); the rest are not the vendor's logo — see `brand` in
 *  lib/integrations.ts for why — but the mark is the vendor's own colour,
 *  so the grid still scans by brand rather than by reading every name. */
const GLYPH: Record<string, LucideIcon> = {
  typeform: FileText,
  calendly: CalendarDays,
  close: MessageSquare,
  google_forms: FileText,
  stripe: CreditCard,
  whop: Wallet,
  fanbasis: Wallet,
  paypal: Wallet,
  wise: Wallet,
  meta: Megaphone,
  webinarjam: Video,
  wistia: Video,
  twilio: MessageSquare,
  discord: Send,
  zapier: Zap,
  custom_webhook: Webhook,
};

const KIND_TONE: Record<IntegrationKind, string> = {
  webhook: "var(--spectrum-cold-vivid)",
  oauth: "var(--spectrum-mid-vivid)",
  manual: "var(--warning-vivid)",
};

/** The four callbacks `api/public/twilio/$event` accepts — kept in step with
 *  SUPPORTED_EVENTS there. Twilio is a real webhook integration but it is not
 *  a `connector_connections` row: there is nothing to paste here, because the
 *  app authenticates it with TWILIO_AUTH_TOKEN server-side. What a person
 *  actually needs from this page is the URLs, so show them. */
const TWILIO_EVENTS = [
  { event: "sms", label: "Messaging webhook (SMS)" },
  { event: "voice", label: "Voice webhook (incoming call)" },
  { event: "voice-status", label: "Call status callback" },
  { event: "recording", label: "Recording status callback" },
] as const;

function TwilioEndpoints() {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return (
    <div className="space-y-3">
      <p className="text-2xs leading-relaxed text-muted-foreground">
        Paste each URL into the matching field on your Twilio number, then set{" "}
        <code className="rounded bg-muted px-1">TWILIO_AUTH_TOKEN</code> and{" "}
        <code className="rounded bg-muted px-1">TWILIO_WEBHOOK_BASE_URL</code> on the server. Until
        both are set every callback is answered <b>503 “Twilio webhook is not configured”</b>, and
        requests whose signature does not verify are rejected 401.
      </p>
      {TWILIO_EVENTS.map(({ event, label }) => (
        <CopyField key={event} label={label} value={`${origin}/api/public/twilio/${event}`} />
      ))}
      <p className="text-3xs leading-relaxed text-muted-foreground/70">
        Inbound traffic is matched to a workspace by the number it was sent to, so the number also
        has to exist as a connected Twilio communication account. Callbacks for a number that does
        not are acknowledged and ignored rather than retried.
      </p>
    </div>
  );
}

/** Which ids the live connector panel can actually connect. Everything else
 *  in the catalogue is real but configured elsewhere, and says so instead of
 *  offering a button that does nothing. */
const CONNECTABLE = new Set([
  "typeform",
  "calendly",
  "close",
  "stripe",
  "whop",
  "fanbasis",
  "paypal",
  "wise",
  "webinarjam",
  "discord",
  "zapier",
]);

function IntegrationCard({
  item,
  connected,
  isAdmin,
  orgId,
  row,
}: {
  item: Integration;
  connected: boolean;
  isAdmin: boolean;
  orgId?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  row: any;
}) {
  const { connect } = Route.useSearch();
  const targeted = connect === item.id;
  const [open, setOpen] = useState(targeted && !connected);
  const Icon = GLYPH[item.id] ?? Plug;
  const canConnect = CONNECTABLE.has(item.id) || item.id === "meta";
  // Twilio has no credentials to paste, but it does have URLs to copy — so it
  // gets the same expanding panel rather than a dead-end paragraph telling
  // people to find "the per-event URLs on this page" that were never rendered.
  const isTwilio = item.id === "twilio";
  const hasPanel = canConnect || isTwilio;

  return (
    <div
      id={`integration-${item.id}`}
      className={cn(
        "flex scroll-mt-24 flex-col rounded-xl border bg-card p-4 transition-colors",
        connected ? "border-[color:var(--success-vivid)]/45" : "border-border",
        targeted && "ring-2 ring-accent ring-offset-2 ring-offset-background",
      )}
    >
      <div className="flex items-start gap-3">
        {hasProcessorMark(item.id) ? (
          <ProcessorMark processor={item.id} size={40} className="rounded-[0.7rem] shadow-sm" />
        ) : (
          <span
            className="grid h-10 w-10 shrink-0 place-items-center rounded-[0.7rem] text-white shadow-sm"
            style={{ background: item.brand }}
            aria-hidden
          >
            <Icon className="h-5 w-5" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-foreground">{item.name}</span>
            {connected ? (
              <span
                className="delta-pill"
                style={{ "--pill-color": "var(--success-vivid)" } as CSSProperties}
              >
                Connected
              </span>
            ) : (
              <span
                className="delta-pill uppercase tracking-[0.08em]"
                style={{ "--pill-color": KIND_TONE[item.kind] } as CSSProperties}
              >
                {KIND_LABEL[item.kind]}
              </span>
            )}
          </div>
          <p className="mt-1 text-2xs leading-relaxed text-muted-foreground">{item.feeds}</p>
          <p className="mt-1 text-3xs text-muted-foreground/70">Lands on {item.landsOn}</p>
        </div>
        {hasPanel && isAdmin && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className={cn(
              "shrink-0 rounded-full border px-3 py-1.5 text-2xs font-medium transition-colors",
              open
                ? "border-border bg-muted text-foreground"
                : "border-border bg-background text-foreground hover:border-foreground/30",
            )}
          >
            {open ? "Close" : isTwilio ? "Show URLs" : connected ? "Manage" : "Connect"}
          </button>
        )}
      </div>

      {/* The connect form lives in the card rather than in a panel further
          down the page — the setup instructions and the fields they refer
          to belong in the same place. */}
      {open && hasPanel && (
        <div className="mt-3 border-t border-border/70 pt-3">
          {isTwilio ? (
            <TwilioEndpoints />
          ) : item.id === "meta" ? (
            <MetaConnectorCard row={row} isAdmin={isAdmin} />
          ) : (
            <ConnectorCard
              connectorId={item.id as never}
              row={row}
              isAdmin={isAdmin}
              orgId={orgId}
            />
          )}
        </div>
      )}

      {/* Twilio keeps its summary visible alongside the panel: the panel is
          admin-only, and without this a non-admin would see a card with no
          explanation of how it is set up at all. */}
      {(!hasPanel || (isTwilio && !open)) && (
        <p className="mt-3 border-t border-border/70 pt-3 text-2xs leading-relaxed text-muted-foreground">
          {item.setup}
        </p>
      )}
    </div>
  );
}

function IntegrationsPage() {
  const { connect } = Route.useSearch();
  // Bring the integration a Connect button pointed at into view. "payments"
  // means any processor, so it lands on the Money group.
  useEffect(() => {
    if (!connect) return;
    const el = document.getElementById(
      connect === "payments" ? "integration-group-money" : `integration-${connect}`,
    );
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [connect]);
  const { data: org } = useCurrentOrg();
  const { isAdmin } = useRole();
  const orgId = (org as { org_id?: string } | undefined)?.org_id;
  const { data: rows = [] } = useConnections(orgId);
  const byId = new Map(rows.map((r) => [r.connector_id, r]));

  const connectedCount = ALL_INTEGRATIONS.filter(
    (i) => byId.get(i.id)?.state === "connected",
  ).length;
  const counts = {
    webhook: ALL_INTEGRATIONS.filter((i) => i.kind === "webhook").length,
    oauth: ALL_INTEGRATIONS.filter((i) => i.kind === "oauth").length,
    manual: ALL_INTEGRATIONS.filter((i) => i.kind === "manual").length,
  };

  return (
    <>
      <TopBar
        title="Integrations"
        subtitle="Every outside system this workspace reads from or writes to."
      />
      <div className="space-y-6 p-4 md:p-6">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {(
            [
              ["Connected", connectedCount, ShieldCheck, "var(--success-vivid)", "Live right now."],
              [
                "Webhook",
                counts.webhook,
                Webhook,
                KIND_TONE.webhook,
                "Push data in once connected here.",
              ],
              [
                "OAuth",
                counts.oauth,
                PlugZap,
                KIND_TONE.oauth,
                "Authorised here; pulls on a schedule.",
              ],
              [
                "Manual setup",
                counts.manual,
                Link2,
                KIND_TONE.manual,
                "Real, but configured elsewhere.",
              ],
            ] as const
          ).map(([label, n, Icon, tone, blurb]) => (
            <div
              key={label}
              className="metric-card"
              style={{ "--chip-color": tone } as CSSProperties}
            >
              <div className="flex items-center gap-2.5 px-4 pt-4">
                <span className="metric-chip" aria-hidden>
                  <Icon />
                </span>
                <span className="text-3xs font-semibold uppercase tracking-[0.09em] text-foreground/75">
                  {label}
                </span>
              </div>
              <div className="px-4 pb-3 pt-2.5">
                <div className="font-sans text-[1.75rem] font-bold leading-none tabular-nums">
                  {n}
                </div>
                <div className="mt-1.5 text-2xs leading-snug text-muted-foreground">{blurb}</div>
              </div>
              <div className="accent-rule mt-auto" />
            </div>
          ))}
        </div>

        {INTEGRATION_GROUPS.map((g) => (
          <section
            key={g.group}
            id={`integration-group-${g.group.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
            className={cn(
              "scroll-mt-24 space-y-3",
              connect === "payments" &&
                g.group === "Money" &&
                "rounded-xl ring-2 ring-accent ring-offset-4 ring-offset-background",
            )}
          >
            <SlimHeader
              icon={<PlugZap />}
              title={`${g.group} · ${g.items.length}`}
              subtitle={g.blurb}
              accent={g.group === "Money" ? "success" : "accent"}
            />
            {/* items-start, so a card is only as tall as its own content. The
                default `stretch` made every card in a row match the tallest —
                a manual-setup card with a paragraph of instructions left its
                neighbour with a block of dead space under two lines of text.
                A card that expands now grows alone.

                The last card of an odd-numbered group would otherwise sit by
                itself in a half-empty row, so it spans the full width at the
                two-column breakpoint. At three columns the arithmetic differs
                (5 items fill as 3+2, 3 items as one full row), so that span is
                reset rather than left to misfire. */}
            <div
              className={cn(
                "grid grid-cols-1 items-start gap-3 lg:grid-cols-2 2xl:grid-cols-3",
                "lg:[&>*:nth-child(odd):last-child]:col-span-2",
                "2xl:[&>*:nth-child(odd):last-child]:col-span-1",
              )}
            >
              {g.items.map((item) => (
                <IntegrationCard
                  key={item.id}
                  item={item}
                  connected={byId.get(item.id)?.state === "connected"}
                  isAdmin={isAdmin}
                  orgId={orgId}
                  row={byId.get(item.id)}
                />
              ))}
            </div>
          </section>
        ))}

        {orgId && (
          <section id="content-channels" className="scroll-mt-24 space-y-3">
            <SlimHeader
              icon={<PlugZap />}
              title="Content channels"
              subtitle="Instagram, TikTok, YouTube, LinkedIn and Meta Ads numbers on the Content Command Center, through one Windsor.ai key"
            />
            <ContentChannelsPanel orgId={orgId} />
          </section>
        )}

        {orgId && (
          <section className="space-y-3">
            <SlimHeader
              icon={<PlugZap />}
              title="Calling & texting"
              subtitle="Twilio for the dialer, Sendblue for texts and blasts. Setup steps: docs/twilio-sendblue-setup.md"
            />
            <CommsSetupPanel orgId={orgId} isAdmin={isAdmin} />
          </section>
        )}

        {orgId && (
          <section className="space-y-3">
            <SlimHeader
              icon={<PlugZap />}
              title="Email"
              subtitle="Resend sends from your own domain and brings replies back. Setup steps: docs/email-setup.md"
            />
            <EmailSetupPanel orgId={orgId} isAdmin={isAdmin} />
          </section>
        )}

        {orgId && (
          <section className="space-y-3">
            <SlimHeader
              icon={<PlugZap />}
              title="Marketing email"
              subtitle="Kit keeps your newsletters and sequences; lead activity there shows in the Inbox. Setup steps: docs/kit.md"
            />
            <KitSetupPanel orgId={orgId} />
          </section>
        )}

        <section className="space-y-3">
          <SlimHeader
            icon={<Webhook />}
            title="Generic ingest endpoint"
            subtitle="For Google Forms and anything else that can POST JSON"
          />
          <IngestEndpointCard orgId={orgId} isAdmin={isAdmin} />
        </section>
      </div>
    </>
  );
}
