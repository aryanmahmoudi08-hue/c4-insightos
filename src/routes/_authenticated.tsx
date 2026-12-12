import { createFileRoute, Outlet, useNavigate } from "@tanstack/react-router";
import { BrandLoader } from "@/components/brand-loader";
import { CardLayoutProvider } from "@/hooks/use-card-layout";
import { DialerProvider } from "@/components/dialer/dialer-provider";
import { CallBar } from "@/components/dialer/call-bar";
import { useEffect } from "react";
import { MotionConfig } from "motion/react";
import { useAuth, useCurrentOrg } from "@/hooks/use-auth";
import { useRole } from "@/hooks/use-role";
import { DialerCallbackFab } from "@/components/dialer-callback-fab";
import { AppSidebar } from "@/components/app-sidebar";
import { AccessRequired } from "@/components/access-required";
import { DateRangeProvider } from "@/hooks/use-date-range";
import { DisplayCurrencyProvider } from "@/hooks/use-display-currency";
import { DisplayTimezoneProvider } from "@/hooks/use-display-timezone";
import { DemoModeProvider } from "@/hooks/use-demo-mode";
import { SidebarCollapsedProvider, useSidebarCollapsed } from "@/hooks/use-sidebar-collapsed";
import { LiveTicker } from "@/components/live-ticker";
import { LiveActivityPanel } from "@/components/live-activity-panel";
import {
  useLiveActivityAllowed,
  useLiveActivityPanel,
  useWideScreen,
} from "@/hooks/use-live-activity";
import { CommandPalette } from "@/components/command-palette";
import { RouteAccessGate } from "@/components/resource-gate";
import { CustomCharts } from "@/components/custom-charts";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated")({ component: AuthedLayout });

function AuthedLayout() {
  const { user, loading } = useAuth();
  const nav = useNavigate();
  useEffect(() => {
    if (!loading && !user) nav({ to: "/welcome" });
  }, [loading, user, nav]);

  // Server-side access gate: a valid Supabase session alone is not enough
  // to reach the app shell — the user also needs an approved `memberships`
  // row (see ensureWorkspaceForUser, which no longer auto-creates one).
  // `useCurrentOrg()` is only `enabled` once `user` exists, so this never
  // fires for a signed-out visitor; devBypass always resolves to the fixed
  // DEV_BYPASS_ORG and is unaffected.
  const orgQuery = useCurrentOrg();

  if (loading || !user) {
    return <BrandLoader stage="auth" />;
  }

  if (orgQuery.isPending) {
    return <BrandLoader stage="workspace" />;
  }

  if (orgQuery.isError || !orgQuery.data?.org_id) {
    return <AccessRequired email={user.email} />;
  }

  return (
    <DateRangeProvider>
      <DisplayCurrencyProvider>
        <DisplayTimezoneProvider>
          <DemoModeProvider>
            <SidebarCollapsedProvider>
              {/* Systemic prefers-reduced-motion gate (B5) — every `motion.*` component
                under here (sidebar's sliding indicator, command palette entrance,
                BentoGrid, future page work) automatically respects it without each
                one needing its own useReducedMotion() check. */}
              <MotionConfig reducedMotion="user">
                {/* One Twilio device for the whole app, so a call keeps going
                    while the rep moves between pages. */}
                <DialerProvider>
                  <CardLayoutProvider>
                    <AuthedShell />
                    <CallBar />
                  </CardLayoutProvider>
                </DialerProvider>
              </MotionConfig>
            </SidebarCollapsedProvider>
          </DemoModeProvider>
        </DisplayTimezoneProvider>
      </DisplayCurrencyProvider>
    </DateRangeProvider>
  );
}

function AuthedShell() {
  const { collapsed } = useSidebarCollapsed();
  const { devBypass } = useAuth();
  const { data: org } = useCurrentOrg();
  const orgId = (org as { org_id?: string } | undefined)?.org_id;
  const { hasRole } = useRole();
  // A callback gets booked the moment it's agreed, which is rarely while
  // the dialer happens to be standing on their own dashboard. Mounting it
  // in the shell means it is reachable from wherever they are — including
  // mid-call on a lead's record — instead of costing a navigation that
  // loses their place. Dialers only: it writes a dialer_callback work item,
  // so it would be a dead control for every other role.
  const showCallbackFab = hasRole("inbound_dialer") && !!orgId;
  // On wide screens the Live activity panel sits beside the page, so the
  // page makes room for it; on smaller ones it slides over the page.
  const activityAllowed = useLiveActivityAllowed();
  const activityPanel = useLiveActivityPanel();
  const wide = useWideScreen();
  const panelBeside = activityAllowed && activityPanel.open && wide;
  return (
    <div className="app-canvas min-h-screen">
      <AppSidebar />
      <CommandPalette />
      <main
        className={cn(
          "relative min-h-screen overflow-x-clip transition-[margin] duration-200",
          collapsed ? "ml-0 md:ml-14" : "ml-0 md:ml-60",
        )}
        style={panelBeside ? { marginRight: activityPanel.width } : undefined}
      >
        <LiveTicker />
        <RouteAccessGate>
          <Outlet />
          <CustomCharts />
        </RouteAccessGate>
      </main>
      {showCallbackFab && <DialerCallbackFab orgId={orgId!} devBypass={devBypass} />}
      <LiveActivityPanel />
    </div>
  );
}
