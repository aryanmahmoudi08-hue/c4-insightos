import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { useRole } from "@/hooks/use-role";
import { useResourcePermissions } from "@/hooks/use-resource-permission";
import { useRepCash } from "@/hooks/use-rep-cash";
import { useMoney } from "@/hooks/use-money";
import { listClientWorkspacesFn } from "@/lib/client-workspaces.functions";
import {
  HomeSection,
  HomeStat,
  FocusRow,
  FocusEmpty,
  HomeGrid,
  type HomeTone,
} from "./home-shared";
import { clientAtRiskReason } from "@/lib/client-risk";
import { localISODate } from "@/lib/date-range";
import { buildRecoveryQueue, type RecoveryBucketKey } from "@/lib/mentee-payments";
import { CalendarClock, Inbox } from "lucide-react";
import {
  mockAdminPaymentsToday,
  mockAdminCallsToday,
  mockAdminClients,
  mockAdminClientPayments,
} from "@/lib/home-dev-mock-data";

const TODAY = localISODate(new Date());
const YESTERDAY = localISODate(new Date(Date.now() - 86400e3));
/** A booked call this long past its start with no report on it is treated as
 *  unreported — long enough for any call to have ended. */
const REPORT_GRACE_MS = 60 * 60 * 1000;
const DEFAULT_RENEWAL_AT_RISK_DAYS = 14;

const OVERDUE_BUCKETS: RecoveryBucketKey[] = ["overdue_1_7", "overdue_8_30", "overdue_30_plus"];

type NeedRow = {
  key: string;
  tone: HomeTone;
  label: string;
  detail?: string;
  to: string;
  search?: Record<string, string>;
};

/**
 * Home for owners and admins: what needs someone today, not another copy of
 * Main Hub's numbers. Every row is a count of real, open work with a link to
 * where it gets done; a row with nothing in it isn't shown, and an empty list
 * says so. Today's calendar sits beside it, with today's three numbers.
 */
export function HomeAdmin({ orgId }: { orgId: string }) {
  const { devBypass } = useAuth();
  const { isAdmin } = useRole();
  const { getPerm } = useResourcePermissions();
  const canEditPayments = getPerm("payments").can_edit;
  const money = useMoney();
  const repCash = useRepCash();
  const listWorkspaces = useServerFn(listClientWorkspacesFn);

  const { data: paymentsToday = [] } = useQuery({
    queryKey: ["home-admin-payments-today", orgId, devBypass],
    enabled: !!orgId,
    queryFn: async () => {
      if (devBypass) return mockAdminPaymentsToday();
      const { data, error } = await supabase
        .from("payments")
        .select("amount_cents, status, collected_at")
        .eq("org_id", orgId)
        .eq("status", "paid")
        .gte("collected_at", `${TODAY}T00:00:00`)
        .lte("collected_at", `${TODAY}T23:59:59`);
      if (error) throw error;
      return data ?? [];
    },
  });

  // Yesterday and today: today's for the calendar and counts, both for
  // calls that have happened and still have no report.
  const { data: calls = [] } = useQuery({
    queryKey: ["home-admin-calls-recent", orgId, devBypass],
    enabled: !!orgId,
    queryFn: async () => {
      if (devBypass) return mockAdminCallsToday();
      const { data, error } = await supabase
        .from("calls")
        .select(
          "id, status, closed, cancelled, contract_value_cents, scheduled_for, closer_name, lead_email",
        )
        .eq("org_id", orgId)
        .gte("scheduled_for", `${YESTERDAY}T00:00:00`)
        .lte("scheduled_for", `${TODAY}T23:59:59`)
        .limit(1000);
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: clients = [] } = useQuery({
    queryKey: ["home-admin-clients", orgId, devBypass],
    enabled: !!orgId,
    queryFn: async () => {
      if (devBypass) return mockAdminClients();
      const { data, error } = await supabase
        .from("clients")
        .select(
          "id, full_name, offer_name, status, renewal_date, renewal_conv_started, expected_next_payment_date, expected_next_payment_cents, contract_value_cents, invested_to_date_cents",
        )
        .eq("org_id", orgId)
        .eq("status", "active")
        .limit(500);
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: clientPayments = [] } = useQuery({
    queryKey: ["home-admin-client-payments", orgId, devBypass],
    enabled: !!orgId && clients.length > 0,
    queryFn: async () => {
      if (devBypass) return mockAdminClientPayments();
      const { data, error } = await supabase
        .from("payments")
        .select("client_id, status, collected_at")
        .eq("org_id", orgId)
        .in(
          "client_id",
          clients.map((c) => c.id),
        );
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: pendingSubmissions = 0 } = useQuery({
    queryKey: ["home-admin-submissions", orgId, devBypass],
    enabled: !!orgId && canEditPayments,
    queryFn: async () => {
      if (devBypass) return 2;
      // payment_submissions is ahead of the generated types.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { count, error } = await (supabase as any)
        .from("payment_submissions")
        .select("id", { count: "exact", head: true })
        .eq("org_id", orgId)
        .eq("status", "pending");
      if (error) throw error;
      return count ?? 0;
    },
  });

  const { data: accessRequests = [] } = useQuery({
    queryKey: ["home-admin-access-requests", orgId, devBypass],
    enabled: !!orgId && isAdmin,
    queryFn: async () => {
      if (devBypass) return [{ full_name: "Jamie Cole" }];
      const { data, error } = await supabase
        .from("membership_requests")
        .select("full_name")
        .eq("org_id", orgId)
        .eq("status", "pending");
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: workspaces } = useQuery({
    queryKey: ["client-workspaces", devBypass],
    enabled: isAdmin && !devBypass,
    queryFn: () => listWorkspaces(),
  });

  const now = Date.now();
  const todays = calls.filter((c) => (c.scheduled_for ?? "").slice(0, 10) === TODAY);
  const cashToday = paymentsToday.reduce((s, p) => s + (p.amount_cents ?? 0), 0);
  const closesToday = todays.filter((c) => c.closed || c.status === "closed").length;
  const isCancelled = (c: { status: string | null; cancelled?: boolean | null }) =>
    !!c.cancelled || c.status === "cancelled";

  // Still on the calendar today: booked, not closed, not cancelled.
  const upcomingToday = todays
    .filter((c) => c.scheduled_for && c.status !== "closed" && !isCancelled(c))
    .filter((c) => new Date(c.scheduled_for!).getTime() > now - REPORT_GRACE_MS)
    .sort((a, b) => (a.scheduled_for ?? "").localeCompare(b.scheduled_for ?? ""));

  // Happened (over an hour ago) and still only "booked": nobody reported it.
  const unreported = calls.filter(
    (c) =>
      c.scheduled_for &&
      c.status === "booked" &&
      !c.closed &&
      !isCancelled(c) &&
      new Date(c.scheduled_for).getTime() < now - REPORT_GRACE_MS,
  );

  const renewalsAtRisk = clients
    .map((c) => ({ client: c, reason: clientAtRiskReason(c, DEFAULT_RENEWAL_AT_RISK_DAYS) }))
    .filter((r) => r.reason !== null);

  const recoveryRows =
    clients.length > 0
      ? buildRecoveryQueue(
          clients.map((c) => ({
            id: c.id,
            full_name: c.full_name,
            offer_name: c.offer_name,
            expected_next_payment_date: c.expected_next_payment_date,
            expected_next_payment_cents: c.expected_next_payment_cents,
            contract_value_cents: c.contract_value_cents,
            invested_to_date_cents: c.invested_to_date_cents,
          })),
          clientPayments.map((p) => ({
            client_id: p.client_id,
            status: p.status,
            collected_at: p.collected_at!,
          })),
        )
      : [];
  const overdueRows = recoveryRows.filter((r) => OVERDUE_BUCKETS.includes(r.bucket));
  const atRiskCents = overdueRows.reduce((s, r) => s + r.amountCents, 0);

  const unassigned = canEditPayments ? (repCash.data?.unassigned ?? []) : [];
  const waitingInvites = (workspaces?.rows ?? []).filter((r) => r.state === "waiting");
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  // Most urgent first: money at risk, then money waiting on a decision, then
  // records that are incomplete, then people waiting to get in.
  const needs: NeedRow[] = [];
  if (overdueRows.length)
    needs.push({
      key: "overdue",
      tone: "destructive",
      label: `${plural(overdueRows.length, "overdue installment")} · ${money(atRiskCents)} at risk`,
      detail: overdueRows
        .slice(0, 3)
        .map((r) => r.client.full_name)
        .join(" · "),
      to: "/payments",
    });
  if (pendingSubmissions)
    needs.push({
      key: "submissions",
      tone: "warning",
      label: `${plural(pendingSubmissions, "payment")} from reps waiting for approval`,
      detail: "Approve or reject on Payments → Rep credit",
      to: "/payments",
    });
  if (unassigned.length)
    needs.push({
      key: "unassigned",
      tone: "warning",
      label: `${plural(unassigned.length, "payment")} with no rep credited`,
      detail: `${money(unassigned.reduce((s, u) => s + u.amountCents, 0))} · pick the closer and setter under "Who sold this?"`,
      to: "/payments",
    });
  if (unreported.length)
    needs.push({
      key: "unreported",
      tone: "warning",
      label: `${plural(unreported.length, "call")} from today or yesterday with no report`,
      detail: [...new Set(unreported.map((c) => c.closer_name).filter(Boolean))]
        .slice(0, 3)
        .join(" · "),
      to: "/closer",
    });
  if (renewalsAtRisk.length)
    needs.push({
      key: "renewals",
      tone: "warning",
      label: `${plural(renewalsAtRisk.length, "renewal")} due soon or overdue`,
      detail: renewalsAtRisk
        .slice(0, 3)
        .map((r) => `${r.client.full_name} (${r.reason})`)
        .join(" · "),
      to: "/payments",
    });
  if (accessRequests.length)
    needs.push({
      key: "access",
      tone: "neutral",
      label: `${plural(accessRequests.length, "person", "people")} asking to join`,
      detail: accessRequests
        .slice(0, 3)
        .map((r) => r.full_name)
        .join(" · "),
      to: "/team",
    });
  if (waitingInvites.length)
    needs.push({
      key: "invites",
      tone: "neutral",
      label: `${plural(waitingInvites.length, "client workspace")} waiting for its admin to sign in`,
      detail: waitingInvites
        .slice(0, 3)
        .map((w) => w.orgName)
        .join(" · "),
      to: "/permissions",
    });

  return (
    <HomeGrid
      main={
        <HomeSection
          title="Needs you"
          subtitle={needs.length ? `${needs.length} open` : undefined}
          icon={<Inbox className="h-4 w-4" />}
          tone={needs.some((n) => n.tone === "destructive") ? "destructive" : "warning"}
        >
          {needs.length === 0 ? (
            <FocusEmpty label="Nothing needs you right now." />
          ) : (
            needs.map((n) => (
              <FocusRow
                key={n.key}
                tone={n.tone}
                label={n.label}
                detail={n.detail || undefined}
                to={n.to}
                search={n.search}
              />
            ))
          )}
        </HomeSection>
      }
      side={
        <>
          <HomeSection title="Today" icon={<CalendarClock className="h-4 w-4" />} tone="cold">
            <div className="grid grid-cols-3 divide-x divide-border rounded-xl border border-border bg-card shadow-[var(--shadow-xs)]">
              {[
                { label: "Cash", value: money(cashToday) },
                { label: "Closes", value: closesToday },
                { label: "Calls", value: todays.filter((c) => !isCancelled(c)).length },
              ].map((t) => (
                <div key={t.label} className="min-w-0 px-3 py-2.5">
                  <div className="text-2xs text-muted-foreground">{t.label}</div>
                  <div className="truncate text-lg font-semibold tabular-nums">{t.value}</div>
                </div>
              ))}
            </div>
          </HomeSection>

          <HomeSection
            title="Still on the calendar"
            subtitle="Today, booked and not yet over"
            icon={<CalendarClock className="h-4 w-4" />}
            tone="cold"
          >
            {upcomingToday.length === 0 ? (
              <FocusEmpty label="Nothing left on the calendar today." />
            ) : (
              upcomingToday.slice(0, 6).map((c) => (
                <FocusRow
                  key={c.id}
                  label={`${c.lead_email ?? "Booked call"}${c.closer_name ? ` · ${c.closer_name}` : ""}`}
                  detail={new Date(c.scheduled_for!).toLocaleTimeString([], {
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                  to="/team-calendar"
                />
              ))
            )}
          </HomeSection>
        </>
      }
    />
  );
}
