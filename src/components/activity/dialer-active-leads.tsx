import { Link } from "@tanstack/react-router";
import { MetricDetailPanel } from "@/components/metric-detail-panel";
import { deriveDialStatus } from "./activity-shared";
import type { ActivityModuleState } from "./use-activity-module";

/** The inbound dialer's list of active leads available to dial. */
export function DialerActiveLeads({ p }: { p: ActivityModuleState }) {
  const {
    devBypass,
    range,
    isDialer,
    offerTiers,
    repNamesById,
    dialAttemptByLead,
    markDialedMutation,
    ticketTierSplit,
    activeLeadsTier,
    setActiveLeadsTier,
    activeLeadsDrilldownRows,
    callbacks,
  } = p;
  return (
    <>
      {isDialer && (
        <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
          <div className="mb-3 text-3xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Active leads available to dial
          </div>
          <div
            className="grid gap-3"
            style={{
              gridTemplateColumns: `repeat(${Math.max(1, ticketTierSplit.byTier.length + 1)}, minmax(0, 1fr))`,
            }}
          >
            {ticketTierSplit.byTier.map((tier, i) => (
              <button
                key={tier.key}
                type="button"
                onClick={() => setActiveLeadsTier(tier.key)}
                disabled={tier.count === 0}
                className={`rounded-xl border border-border/70 bg-background/40 p-3 text-left transition hover:bg-background/60 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:border-border/70 disabled:hover:bg-background/40 ${i % 2 === 0 ? "hover:border-spectrum-hot/50" : "hover:border-spectrum-mid/50"}`}
              >
                <div className="truncate text-3xs uppercase tracking-wider text-muted-foreground">
                  {tier.label}
                </div>
                <div
                  className={`mt-2 font-sans tabular-nums text-xl font-semibold ${i % 2 === 0 ? "text-spectrum-hot" : "text-spectrum-mid"}`}
                >
                  {tier.count}
                </div>
              </button>
            ))}
            <div className="rounded-xl border border-border/70 bg-background/40 p-3">
              <div className="text-3xs uppercase tracking-wider text-muted-foreground">
                Unclassified
              </div>
              <div className="mt-2 font-sans tabular-nums text-xl font-semibold text-muted-foreground">
                {ticketTierSplit.unclassified}
              </div>
            </div>
          </div>
          {ticketTierSplit.byTier.length === 0 && (
            <div className="mt-2 text-3xs text-muted-foreground">
              No ticket tiers configured yet — define them in Client DNA → Offer / Ticket / Payment
              Configuration.
            </div>
          )}
          {ticketTierSplit.unclassified > 0 && (
            <div className="mt-2 text-3xs text-muted-foreground">
              Unclassified leads have no ticket_tier set on the lead record, or their value doesn't
              match a currently configured tier.
            </div>
          )}
          <MetricDetailPanel
            open={activeLeadsTier != null}
            onOpenChange={(v) => !v && setActiveLeadsTier(null)}
            title={`${offerTiers.find((t) => t.key === activeLeadsTier)?.label ?? activeLeadsTier} leads available to dial`}
            subtitle={`${activeLeadsDrilldownRows.length} active lead${activeLeadsDrilldownRows.length === 1 ? "" : "s"} · ${range.from} → ${range.to} · not yet closed, disqualified, or no-showed`}
            columns={[
              {
                key: "lead",
                label: "Lead",
                render: (l) => (
                  <Link
                    to="/leads"
                    search={{ leadId: l.id }}
                    className="font-medium text-primary hover:underline"
                  >
                    {l.full_name ?? l.handle ?? "Unnamed lead"}
                  </Link>
                ),
              },
              {
                key: "phone",
                label: "Phone",
                render: (l) =>
                  l.phone ? (
                    <a
                      href={`tel:${l.phone.replace(/[^\d+]/g, "")}`}
                      className="text-primary hover:underline"
                    >
                      {l.phone}
                    </a>
                  ) : (
                    "—"
                  ),
              },
              {
                key: "email",
                label: "Email",
                render: (l) => l.email ?? "—",
              },
              {
                key: "source",
                label: "Source",
                render: (l) => l.source_platform ?? l.source_campaign ?? "Unknown",
              },
              {
                key: "created",
                label: "Created",
                render: (l) => (l.created_at ? new Date(l.created_at).toLocaleDateString() : "—"),
              },
              {
                key: "age",
                label: "Age",
                render: (l) => {
                  if (!l.created_at) return "—";
                  const days = Math.floor(
                    (Date.now() - new Date(l.created_at).getTime()) / 86_400_000,
                  );
                  return `${days}d`;
                },
              },
              {
                key: "status",
                label: "Status",
                render: (l) => l.status.replace(/_/g, " "),
              },
              {
                key: "dialStatus",
                label: "Dial status",
                render: (l) => {
                  const dialStatus = deriveDialStatus(l, dialAttemptByLead.get(l.id));
                  const tone =
                    dialStatus === "Available"
                      ? "text-spectrum-cold"
                      : dialStatus === "Connected" || dialStatus === "Booked"
                        ? "text-spectrum-hot"
                        : "text-muted-foreground";
                  return <span className={`text-xs font-semibold ${tone}`}>{dialStatus}</span>;
                },
              },
              {
                key: "dialAction",
                label: "",
                render: (l) => {
                  if (deriveDialStatus(l, dialAttemptByLead.get(l.id)) !== "Available") return null;
                  return (
                    <button
                      type="button"
                      title="Mark as dialed — manual fallback for when a real dial isn't captured automatically"
                      onClick={() => markDialedMutation.mutate(l.id)}
                      disabled={markDialedMutation.isPending || devBypass}
                      className="rounded-md border border-border/70 px-2 py-1 text-3xs font-semibold uppercase tracking-wide text-muted-foreground transition hover:border-primary/50 hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Mark Dialed
                    </button>
                  );
                },
              },
              {
                key: "assigned",
                label: "Assigned rep",
                render: (l) =>
                  l.assigned_setter_id
                    ? (repNamesById[l.assigned_setter_id] ??
                      `Rep ${l.assigned_setter_id.slice(0, 8)}`)
                    : "Unassigned",
              },
              {
                key: "nextFollowUp",
                label: "Next follow-up",
                render: (l) => {
                  const cb = callbacks.find((c) => c.entity_id === l.id && c.state !== "completed");
                  return cb?.due_at ? new Date(cb.due_at).toLocaleString() : "Not scheduled";
                },
              },
              {
                key: "qualification",
                label: "Qualification notes",
                render: (l) => l.qualification_notes ?? "—",
              },
            ]}
            rows={activeLeadsDrilldownRows}
            rowKey={(l) => l.id}
            cap={{
              status: "insufficient_data",
              sentence: `A pipeline snapshot for ${range.from} → ${range.to}, not a funnel stage — no prior-stage constraint to derive.`,
            }}
            working={{
              status: "insufficient_data",
              sentence:
                "Dial status (Dialed/Connected) comes from real call events where Twilio is connected. Per-dialer assignment tracking on the lead record still isn't connected, so 'Assigned rep' only reflects who the lead was assigned to, not who actually dialed it.",
            }}
            emptyRowsLabel="No leads in this tier right now."
          />
        </div>
      )}
    </>
  );
}
