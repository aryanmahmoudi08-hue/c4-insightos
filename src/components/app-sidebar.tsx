import { toast } from "sonner";
import { useCardLayout } from "@/hooks/use-card-layout";
import { pageKey } from "@/lib/card-layout";
import { clearOverrides } from "@/lib/demo-overrides";
import { Link, useLocation, useNavigate, useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";
import {
  LayoutDashboard,
  Home,
  Video,
  GitBranch,
  MessageSquare,
  Inbox,
  Workflow,
  PhoneCall,
  Users,
  BadgeCheck,
  TrendingUp,
  Sparkles,
  Settings,
  LogOut,
  Bell,
  Search,
  Brain,
  Activity,
  PhoneIncoming,
  PlugZap,
  ChevronDown,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  UserPlus,
  Menu,
  X,
  CalendarDays,
  ShieldCheck,
  Sun,
  Moon,
  FileText,
  ClipboardCheck,
  FlaskConical,
  DollarSign,
  Radar,
  HelpCircle,
  KanbanSquare,
  Send,
  SlidersHorizontal,
  Check,
  Link2,
  RotateCcw,
  ImageUp,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, useCurrentOrg, disableDevBypass } from "@/hooks/use-auth";
import { useServerFn } from "@tanstack/react-start";
import { listMyWorkspacesFn } from "@/lib/workspace.functions";
import { setActiveWorkspaceId } from "@/lib/active-workspace";
import { WorkspaceIcon, WorkspaceIconDialog } from "@/components/workspace-icon-dialog";
import { useRole } from "@/hooks/use-role";
import { useMyProfile } from "@/hooks/use-my-profile";
import { useResourcePermissions } from "@/hooks/use-resource-permission";
import { useDemoMode } from "@/hooks/use-demo-mode";
import { ROLE_LABELS, PATH_TO_RESOURCE, type ManagedRole } from "@/lib/permissions";
import { Button } from "@/components/ui/button";
import { AvatarInitials } from "@/components/ui/avatar-initials";
import { Switch } from "@/components/ui/switch";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useEffect, useRef, useState, type ReactNode } from "react";
import ascendOsStackedWhite from "@/assets/ascend-mark.svg";
import ascendOsStackedBlack from "@/assets/ascend-mark.svg";
import ascendOsInlineWhite from "@/assets/ascendos-logo-light-text.svg";
import ascendOsInlineBlack from "@/assets/ascendos-logo-dark-text.svg";
import { DateRangePicker } from "@/components/date-range-picker";
import { useDateRange } from "@/hooks/use-date-range";
import { useTheme } from "@/hooks/use-theme";
import { useSidebarCollapsed } from "@/hooks/use-sidebar-collapsed";
import { useDisplayCurrency } from "@/hooks/use-display-currency";
import { DISPLAY_CURRENCIES } from "@/lib/currency";
import { openCommandPalette } from "@/components/command-palette";
import { PageHero } from "@/components/page-hero";
import { pageIdentityFor } from "@/lib/page-identity";
import { getContentDashSetupFn } from "@/lib/content-dash.functions";
import { CHANNEL_BY_ID, CHANNEL_IDS } from "@/lib/content-dash/channels";
import ChannelLogo from "@/components/content-dash/ui/ChannelLogo";

type NavItem = {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  soon?: boolean;
  search?: Record<string, string>;
  /** Renders indented, as a child of the item directly above it — used for
   * the Content Command Center section deep-links (Traffic/Attribution/
   * Content Signals), which all point at "/content" with a different
   * `search.section` rather than being real separate routes. */
  sub?: boolean;
  /** A brand mark drawn left of a sub-item's label (the channel links under
   * Content Command Center), in place of the icon sub-items don't get. */
  logo?: ReactNode;
};

// Primary rail categories (the category selector) — each maps to a
// flat list of existing routes (the actual route selector, rendered in the
// secondary panel). Regrouped from the app's real IA: Rep Dash split out of
// Sales (sales-process/pipeline vs. individual rep execution dashboards are
// a real distinction worth its own top-level category), Client DNA +
// Messaging folded into Content, Traffic + Weekly Report folded into
// Analytics. No route added, removed, or renamed — only which category it's
// filed under changed.
// Home is its own single-item category, separate from Main — a personal,
// role-aware operating page, not the organizational Main Hub. Both are
// single-selection categories (see the `activeCategoryHasPanel` derivation
// below), so neither ever opens a contextual panel.
const HOME_NAV: NavItem[] = [{ to: "/home", label: "Home", icon: Home }];

const MAIN_NAV: NavItem[] = [{ to: "/dashboard", label: "Main Hub", icon: LayoutDashboard }];

const SALES_NAV: NavItem[] = [
  { to: "/crm", label: "CRM", icon: KanbanSquare },
  { to: "/inbox", label: "Inbox", icon: Inbox },
  { to: "/automations", label: "Automations", icon: Workflow },
  { to: "/leads", label: "Leads", icon: Users },
  { to: "/links", label: "Link builder", icon: Link2 },
  { to: "/sms-blasts", label: "SMS Blasts", icon: Send },
  { to: "/eod-reports", label: "EOD Reports", icon: ClipboardCheck },
];

const REPDASH_NAV: NavItem[] = [
  { to: "/dm-setter", label: "DM Setter", icon: MessageSquare },
  { to: "/inbound-dialer", label: "Inbound Dialer", icon: PhoneIncoming },
  { to: "/closer", label: "Closer", icon: PhoneCall },
];

const TEAM_NAV: NavItem[] = [
  { to: "/team", label: "Team Members", icon: Users },
  { to: "/team-calendar", label: "Team Calendars", icon: CalendarDays },
  { to: "/hiring", label: "Hiring", icon: UserPlus },
];

// Mentees & Renewals retired as its own route — its full renewal-pipeline/
// health/notes functionality now lives inside Payments (MenteeRenewalPanel),
// alongside the payment ledger. Onboarding and Results are untouched.
const MENTEES_NAV: NavItem[] = [
  { to: "/onboarding", label: "Mentee Onboarding", icon: Brain },
  { to: "/fulfillment", label: "Mentee Results", icon: BadgeCheck },
];

// PAYMENTS — the master payment ledger (which processor, deposit vs.
// installment vs. PIF vs. renewal, real catalog-linked plan structure,
// high/low ticket split). Single-item category, same treatment as Home/
// Main — payments only ever attach to a closed client, never a pre-close
// lead, so it's grouped right after Mentees.
const PAYMENTS_NAV: NavItem[] = [{ to: "/payments", label: "Payments", icon: DollarSign }];

// Messaging (Email & SMS) intentionally deferred — its nav entry was
// removed from here (used to point at /outreach). The route/component are
// preserved, not deleted; see src/deferred-features/outreach-route.tsx.deferred.
// Content Command Center's sub-links jump to parts of its one page
// (?section=, scrolled to by ContentBoard): the Main Content Hub at the top,
// cash & leads, then one per channel. The channel links are filled in per
// workspace in AppSidebar (contentChannelNav), so a channel the workspace
// doesn't use has no link either.
const CONTENT_NAV_TOP: NavItem[] = [
  { to: "/content", label: "Content Command Center", icon: Video },
  {
    to: "/content",
    label: "Main Content Hub",
    icon: Video,
    search: { section: "content-overview" },
    sub: true,
  },
  {
    to: "/content",
    label: "Cash & Leads",
    icon: DollarSign,
    search: { section: "content-cash" },
    sub: true,
  },
];
const CONTENT_NAV_BOTTOM: NavItem[] = [
  { to: "/content-calendar", label: "Content Calendar", icon: CalendarDays },
];

// CLIENT DNA — pulled out of Content (it's client profile/offer data, not a
// content-production surface) into its own rail icon, same treatment as
// System: not one of the primary categories, so it lives in the
// utility footer instead.
const CLIENT_DNA_NAV: NavItem[] = [{ to: "/copy", label: "Client DNA", icon: Sparkles }];

// Traffic and Attribution are their own pages again: the Content Command
// Center no longer embeds them.
const ANALYTICS_NAV: NavItem[] = [
  { to: "/traffic", label: "Traffic", icon: TrendingUp },
  { to: "/attribution", label: "Attribution", icon: GitBranch },
  { to: "/vsl", label: "VSL Analytics", icon: Video },
  { to: "/webinar-analytics", label: "Webinar Analytics", icon: CalendarDays },
  { to: "/weekly-report", label: "Weekly Report", icon: FileText },
];

// SYSTEM — deliberately not one of the primary categories (admin/
// account routes don't fit any of them), so it lives as its own rail icon
// down in the utility footer instead of the primary category list.
const SYSTEM_NAV: NavItem[] = [
  { to: "/integrations", label: "Integrations", icon: PlugZap },
  { to: "/events", label: "Event Bus", icon: Activity },
];

// HELP — every role's SOP library. Not resource-gated (no PATH_TO_RESOURCE
// entry for /help): everyone gets a Help icon, the page itself decides
// which single document to show based on the signed-in user's own role.
const HELP_NAV: NavItem[] = [{ to: "/help", label: "Help", icon: HelpCircle }];

export function AppSidebar() {
  const loc = useLocation();
  const navigate = useNavigate();
  const { data: org } = useCurrentOrg();
  const { isAdmin, role } = useRole();
  const { getPerm, ready: permsReady } = useResourcePermissions();
  const { demoMode, setDemoMode } = useDemoMode();
  const { theme, toggle } = useTheme();
  const { collapsed, toggle: toggleCollapsed } = useSidebarCollapsed();
  const { user, devBypass } = useAuth();
  // Operators belong to Ascend's workspace and every client's; everyone
  // else has one and never sees the switcher.
  const listMine = useServerFn(listMyWorkspacesFn);
  const { data: myWorkspaces = [] } = useQuery({
    queryKey: ["my-workspaces", user?.id, devBypass],
    enabled: !!user,
    staleTime: 60_000,
    queryFn: () =>
      devBypass
        ? Promise.resolve([
            {
              orgId: org?.org_id ?? "dev-org",
              name: org?.organizations?.name ?? "Dev Workspace",
              role: "owner",
              iconUrl: null,
            },
            {
              orgId: "preview-client",
              name: "Northside Coaching (preview)",
              role: "owner",
              iconUrl: null,
            },
          ])
        : listMine(),
  });
  const { data: me } = useMyProfile();
  const currentIconUrl = myWorkspaces.find((w) => w.orgId === org?.org_id)?.iconUrl ?? null;
  const [iconDialogOpen, setIconDialogOpen] = useState(false);
  const switchWorkspace = (orgId: string) => {
    if (orgId === org?.org_id) return;
    if (devBypass) {
      toast.info("Preview only: switching needs a real sign-in.");
      return;
    }
    setActiveWorkspaceId(orgId);
    // A full load, so nothing from the last workspace stays on screen.
    window.location.assign("/home");
  };
  const orgId = (org as { org_id?: string } | undefined)?.org_id;

  // Sidebar footer identity (spec: full name, role, and the workspace's
  // active offer). Dev bypass has no real Supabase session, so it gets an
  // honest local placeholder rather than a broken query — same convention
  // as every other interactive/identity surface in this app.
  const { data: identity } = useQuery({
    queryKey: ["sidebar-identity", user?.id, orgId, devBypass],
    enabled: !!user,
    queryFn: async () => {
      if (devBypass) return { displayName: "Dev User", offerName: null as string | null };
      const [{ data: profile }, { data: offer }] = await Promise.all([
        supabase.from("profiles").select("display_name").eq("id", user!.id).maybeSingle(),
        orgId
          ? // eslint-disable-next-line @typescript-eslint/no-explicit-any -- "offers" isn't in the generated Supabase types yet
            (supabase as any)
              .from("offers")
              .select("name")
              .eq("org_id", orgId)
              .eq("is_active", true)
              .order("created_at")
              .limit(1)
              .maybeSingle()
          : Promise.resolve({ data: null }),
      ]);
      return {
        displayName: profile?.display_name ?? user!.email?.split("@")[0] ?? "Account",
        offerName: (offer as { name?: string } | null)?.name ?? null,
      };
    },
  });
  const roleLabel = role
    ? (ROLE_LABELS[role as ManagedRole] ??
      role
        .split("_")
        .map((w) => w[0].toUpperCase() + w.slice(1))
        .join(" "))
    : "Member";
  // The channels this workspace uses, for the Content Command Center
  // sub-links (same query and cache as the page itself). Until it loads, or
  // in dev bypass, every channel is listed.
  const getContentSetup = useServerFn(getContentDashSetupFn);
  const { data: contentSetup } = useQuery({
    queryKey: ["content-dash-setup", org?.org_id ?? null],
    enabled: !!org?.org_id && !devBypass,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: () => getContentSetup(),
  });
  const contentNav: NavItem[] = [
    ...CONTENT_NAV_TOP,
    ...(contentSetup?.shownChannels ?? CHANNEL_IDS).map((id) => ({
      to: "/content",
      label: CHANNEL_BY_ID[id].name,
      icon: Video,
      search: { section: `channel-${id}` },
      sub: true,
      logo: <ChannelLogo id={id} size={14} />,
    })),
    ...CONTENT_NAV_BOTTOM,
  ];

  // Real per-resource view permission (Access Control's own role_permissions/
  // member_permissions tables — see useResourcePermissions) rather than the
  // old blanket "manager vs. everyone else" split. Items with no
  // PATH_TO_RESOURCE mapping (none currently in these nav lists) always show.
  // Nothing hides while permissions are still loading, to avoid a flash of
  // an empty sidebar.
  const filterByRole = (items: NavItem[]) =>
    !permsReady
      ? items
      : items.filter((it) => {
          const resource = PATH_TO_RESOURCE[it.to];
          return !resource || getPerm(resource).can_view;
        });

  // The primary rail categories — each a category button in the rail
  // plus the flat item list it reveals in the secondary panel. System is
  // deliberately excluded from this list (see SYSTEM_NAV above) and handled
  // separately as an eighth, visually-secondary rail icon.
  const categories = [
    { key: "home", label: "Home", icon: Home, items: filterByRole(HOME_NAV) },
    { key: "main", label: "Main", icon: LayoutDashboard, items: filterByRole(MAIN_NAV) },
    { key: "sales", label: "Sales", icon: Users, items: filterByRole(SALES_NAV) },
    { key: "repdash", label: "Rep Dash", icon: PhoneCall, items: filterByRole(REPDASH_NAV) },
    { key: "team", label: "Team", icon: UserPlus, items: filterByRole(TEAM_NAV) },
    { key: "mentees", label: "Mentees", icon: BadgeCheck, items: filterByRole(MENTEES_NAV) },
    { key: "payments", label: "Payments", icon: DollarSign, items: filterByRole(PAYMENTS_NAV) },
    { key: "content", label: "Content", icon: Video, items: filterByRole(contentNav) },
    { key: "analytics", label: "Analytics", icon: TrendingUp, items: filterByRole(ANALYTICS_NAV) },
  ].filter((c) => c.items.length > 0);

  // Utility-footer categories — not among the primary rail categories,
  // but still real category selectors with their own panel content. Client
  // DNA lives here rather than nested in Content (it's client profile/offer
  // data, not a content-production surface); System lives here because
  // admin/account routes don't fit any of the primary categories.
  const extraCategories = [
    {
      key: "clientdna",
      label: "Client DNA",
      icon: Sparkles,
      items: filterByRole(CLIENT_DNA_NAV),
    },
    {
      key: "system",
      label: "System",
      icon: Settings,
      items: filterByRole([
        ...SYSTEM_NAV,
        { to: "/settings", label: "Settings", icon: Settings },
        ...(isAdmin
          ? [
              { to: "/permissions", label: "Access Control", icon: ShieldCheck },
              { to: "/customize", label: "Pages & cards", icon: SlidersHorizontal },
            ]
          : []),
      ]),
    },
    {
      key: "help",
      label: "Help",
      icon: HelpCircle,
      items: filterByRole(HELP_NAV),
    },
  ].filter((c) => c.items.length > 0);

  const allGroups = [...categories, ...extraCategories];
  const isActive = (it: NavItem) => {
    const searchObj = (loc.search ?? {}) as Record<string, unknown>;
    const matchesSearch = it.search
      ? Object.entries(it.search).every(([k, v]) => String(searchObj[k] ?? "") === v)
      : true;
    const pathActive = loc.pathname === it.to || (it.to !== "/" && loc.pathname.startsWith(it.to));
    return pathActive && matchesSearch;
  };
  const activeGroupKey = allGroups.find((g) => g.items.some((it) => isActive(it)))?.key ?? "main";

  // Which section headings are folded. Remembered per browser; the section
  // holding the current page always shows open.
  const [folded, setFolded] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem("ascendos.nav.folded") ?? "{}");
    } catch {
      return {};
    }
  });
  const toggleFold = (key: string) =>
    setFolded((f) => {
      const next = { ...f, [key]: !f[key] };
      try {
        localStorage.setItem("ascendos.nav.folded", JSON.stringify(next));
      } catch {
        /* storage blocked: the fold just isn't remembered */
      }
      return next;
    });

  const [mobileOpen, setMobileOpen] = useState(false);

  // Hover-to-expand while collapsed (desktop). Derived from real pointer
  // coordinates against this element's rect, not mouseenter/mouseleave:
  // a route change re-renders the link under a still cursor and fires a
  // spurious mouseleave, which used to snap the sidebar shut mid-click.
  const [hovered, setHovered] = useState(false);
  const hoveredRef = useRef(false);
  const asideRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const checkPointer = (e: PointerEvent) => {
      const el = asideRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const inside =
        e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      if (inside !== hoveredRef.current) {
        hoveredRef.current = inside;
        setHovered(inside);
      }
    };
    document.addEventListener("pointermove", checkPointer, { passive: true });
    return () => document.removeEventListener("pointermove", checkPointer);
  }, []);
  const expandOnFocus = () => setHovered(true);
  const collapseOnBlurIfPointerOutside = () => {
    if (!hoveredRef.current) setHovered(false);
  };
  const expanded = !collapsed || hovered || mobileOpen;
  const closeMobile = () => setMobileOpen(false);

  const itemLink = (it: NavItem, opts: { nested?: boolean } = {}) => {
    const active = isActive(it);
    const Icon = it.icon;
    return (
      <Link
        key={`${it.to}:${it.label}`}
        to={it.to}
        search={it.search as never}
        // Section deep-links scroll within the same page; everything else
        // resets to the top.
        resetScroll={!it.search?.section}
        onClick={closeMobile}
        title={it.label}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] transition-colors",
          opts.nested && expanded && "pl-8",
          it.sub && expanded && (it.logo ? "pl-5 text-xs" : "pl-11 text-xs"),
          !expanded && "justify-center px-0",
          active
            ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
            : "text-sidebar-foreground/75 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
        )}
      >
        {!(opts.nested && expanded) && !it.sub && (
          <Icon className={cn("h-4 w-4 shrink-0", active ? "text-accent" : "opacity-80")} />
        )}
        {it.sub && it.logo}
        {expanded && <span className="flex-1 truncate">{it.label}</span>}
      </Link>
    );
  };

  /** A section: a foldable heading with its pages, or — for a one-page
   *  section — just that page. Collapsed, a section is its icon, which opens
   *  its first page. */
  const section = (g: (typeof allGroups)[number]) => {
    if (g.items.length === 1) return itemLink(g.items[0]);
    const Icon = g.icon;
    const holdsActive = g.key === activeGroupKey;
    if (!expanded) {
      return (
        <button
          key={g.key}
          type="button"
          title={g.label}
          aria-label={g.label}
          onClick={() => navigate({ to: g.items[0].to })}
          className={cn(
            "flex h-8 w-full items-center justify-center rounded-md transition-colors",
            holdsActive
              ? "bg-sidebar-accent text-accent"
              : "text-sidebar-foreground/75 hover:bg-sidebar-accent/60",
          )}
        >
          <Icon className="h-4 w-4" />
        </button>
      );
    }
    const open = holdsActive || !folded[g.key];
    return (
      <div key={g.key}>
        <button
          type="button"
          onClick={() => toggleFold(g.key)}
          aria-expanded={open}
          className="flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-[13px] text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
        >
          <Icon className="h-4 w-4 shrink-0 opacity-80" />
          <span className="flex-1 truncate text-left">{g.label}</span>
          <ChevronDown
            className={cn("h-3.5 w-3.5 opacity-60 transition-transform", !open && "-rotate-90")}
          />
        </button>
        {open && (
          <div className="mt-0.5 space-y-0.5">
            {g.items.map((it) => itemLink(it, { nested: true }))}
          </div>
        )}
      </div>
    );
  };

  const iconBtn =
    "flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground";

  return (
    <>
      <button
        type="button"
        onClick={() => setMobileOpen(true)}
        className="fixed left-3 top-3 z-40 inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-md border border-border bg-card md:hidden"
        aria-label="Open menu"
      >
        <Menu className="h-4 w-4" />
      </button>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 cursor-pointer bg-black/50 md:hidden"
          onClick={closeMobile}
          aria-hidden
        />
      )}
      <aside
        ref={asideRef}
        onFocusCapture={expandOnFocus}
        onBlurCapture={collapseOnBlurIfPointerOutside}
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex flex-col border-r border-sidebar-border bg-[color:var(--sidebar)] transition-[transform,width] duration-150 motion-reduce:transition-none",
          expanded ? "w-60" : "w-60 md:w-14",
          collapsed && hovered && "shadow-[var(--shadow-lg)]",
          mobileOpen ? "translate-x-0" : "-translate-x-full md:translate-x-0",
        )}
      >
        {/* Brand + workspace */}
        <div
          className={cn("flex h-14 items-center gap-2", expanded ? "px-3" : "justify-center px-2")}
        >
          <img
            src={expanded ? ascendOsInlineWhite : ascendOsStackedWhite}
            alt="AscendOS"
            className={cn(
              "theme-logo-dark shrink-0 object-contain",
              expanded ? "h-6 w-auto" : "h-6 w-7",
            )}
          />
          <img
            src={expanded ? ascendOsInlineBlack : ascendOsStackedBlack}
            alt="AscendOS"
            className={cn(
              "theme-logo-light shrink-0 object-contain",
              expanded ? "h-6 w-auto" : "h-6 w-7",
            )}
          />
          {expanded && <span className="flex-1" />}
          <button
            type="button"
            onClick={closeMobile}
            className={cn(iconBtn, "md:hidden")}
            aria-label="Close menu"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {expanded && (
          <div className="space-y-2 px-3 pb-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="flex h-8 w-full items-center gap-2 rounded-md border border-sidebar-border px-2 text-left text-[13px] hover:bg-sidebar-accent/60"
                  title="Workspace"
                >
                  <WorkspaceIcon
                    name={org?.organizations?.name ?? "W"}
                    iconUrl={currentIconUrl}
                    className={currentIconUrl ? undefined : "bg-sidebar-accent"}
                  />
                  <span className="flex-1 truncate">{org?.organizations?.name ?? "Workspace"}</span>
                  <ChevronDown className="h-3.5 w-3.5 opacity-60" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-64">
                {myWorkspaces.length > 1 ? (
                  <>
                    <DropdownMenuLabel className="text-xs text-muted-foreground">
                      Switch workspace
                    </DropdownMenuLabel>
                    {myWorkspaces.map((w) => {
                      const current = w.orgId === org?.org_id;
                      return (
                        <DropdownMenuItem
                          key={w.orgId}
                          onSelect={() => switchWorkspace(w.orgId)}
                          className="gap-2"
                        >
                          <WorkspaceIcon name={w.name} iconUrl={w.iconUrl} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px]">{w.name}</span>
                            <span className="block text-2xs capitalize text-muted-foreground">
                              {w.role.replace(/_/g, " ")}
                            </span>
                          </span>
                          {current && <Check className="h-3.5 w-3.5 text-primary" />}
                        </DropdownMenuItem>
                      );
                    })}
                  </>
                ) : (
                  <DropdownMenuLabel className="text-xs text-muted-foreground">
                    {org?.organizations?.name ?? "Workspace"}
                  </DropdownMenuLabel>
                )}
                {isAdmin && orgId && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => setIconDialogOpen(true)} className="gap-2">
                      <ImageUp className="h-3.5 w-3.5" />
                      <span className="text-[13px]">Workspace icon</span>
                    </DropdownMenuItem>
                  </>
                )}
                {isAdmin && !devBypass && (
                  <>
                    <DropdownMenuSeparator />
                    {/* Mock Data — admin-only, the one place demo fixtures
                        turn on (useDemoMode). */}
                    <div className="px-2 py-2">
                      <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                        <FlaskConical className="h-3 w-3" /> Dev workspace
                      </div>
                      <label className="flex cursor-pointer items-center justify-between gap-3 rounded-md px-1 py-1">
                        <span className="text-xs">
                          <span className="font-medium text-foreground">Mock data</span>
                          <span className="block text-2xs text-muted-foreground">
                            {demoMode ? "On — fixtures, not real data" : "Off — real data only"}
                          </span>
                        </span>
                        <Switch checked={demoMode} onCheckedChange={setDemoMode} />
                      </label>
                      {demoMode && (
                        <button
                          type="button"
                          onClick={() => {
                            clearOverrides();
                            toast.success("Demo edits cleared");
                          }}
                          className="mt-1 w-full cursor-pointer rounded-md px-1 py-1 text-left text-2xs text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground"
                        >
                          Clear demo edits
                        </button>
                      )}
                    </div>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <button
              type="button"
              onClick={openCommandPalette}
              className="flex h-8 w-full items-center gap-2 rounded-md border border-sidebar-border bg-background/40 px-2 text-[13px] text-muted-foreground hover:text-foreground"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="flex-1 text-left">Search</span>
              <kbd className="rounded border border-sidebar-border px-1 text-[10px]">⌘K</kbd>
            </button>
          </div>
        )}
        {!expanded && (
          <div className="flex justify-center pb-2">
            <button
              type="button"
              onClick={openCommandPalette}
              title="Search (⌘K)"
              aria-label="Search"
              className={iconBtn}
            >
              <Search className="h-4 w-4" />
            </button>
          </div>
        )}

        <nav className={cn("flex-1 space-y-0.5 overflow-y-auto py-1", expanded ? "px-3" : "px-2")}>
          {categories.map(section)}
          <div className="my-2 border-t border-sidebar-border" />
          {extraCategories.map(section)}
        </nav>

        {/* You, and the app-level controls */}
        <div
          className={cn(
            "flex items-center gap-1 border-t border-sidebar-border py-2",
            expanded ? "px-3" : "flex-col px-2",
          )}
        >
          {identity && expanded && (
            <Link
              to="/settings"
              className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-1 hover:bg-sidebar-accent/60"
            >
              <AvatarInitials name={identity.displayName} photoUrl={me?.photoUrl} size="sm" />
              <div className="min-w-0">
                <div className="truncate text-[13px] font-medium">{identity.displayName}</div>
                <div className="truncate text-2xs text-muted-foreground">{roleLabel}</div>
              </div>
            </Link>
          )}
          <button
            type="button"
            onClick={toggle}
            title={theme === "dark" ? "Light mode" : "Dark mode"}
            aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            className={iconBtn}
          >
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={async () => {
              // Dev Bypass is read once on mount, so it must be cleared before
              // the hard navigation or it re-authenticates immediately.
              if (devBypass) disableDevBypass();
              setActiveWorkspaceId(null);
              await supabase.auth.signOut();
              window.location.href = "/welcome";
            }}
            title="Sign out"
            aria-label="Sign out"
            className={cn(iconBtn, "hover:bg-destructive/10 hover:text-destructive")}
          >
            <LogOut className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={toggleCollapsed}
            title={collapsed ? "Keep sidebar open" : "Collapse sidebar"}
            aria-label={collapsed ? "Keep sidebar open" : "Collapse sidebar"}
            className={cn(iconBtn, "hidden md:flex")}
          >
            {collapsed ? (
              <ChevronsRight className="h-4 w-4" />
            ) : (
              <ChevronsLeft className="h-4 w-4" />
            )}
          </button>
        </div>
      </aside>
      {/* Outside the aside: the hover-expanded sidebar folds away when the
          menu closes, and the dialog must not fold away with it. */}
      {isAdmin && orgId && (
        <WorkspaceIconDialog
          open={iconDialogOpen}
          onOpenChange={setIconDialogOpen}
          orgId={orgId}
          name={org?.organizations?.name ?? "Workspace"}
          iconUrl={currentIconUrl}
          preview={devBypass}
        />
      )}
    </>
  );
}

export function TopBar({
  title,
  subtitle,
  showDateRange = false,
  hero = true,
}: {
  title: string;
  subtitle?: string;
  showDateRange?: boolean;
  /** Set false on a page that renders its own PageHero — one with status
   *  pills or a toolbar it populates from its own data. Those are richer
   *  than anything this can derive, so the page wins and this stands down
   *  rather than the page getting two heroes. */
  hero?: boolean;
}) {
  const { range, setRange } = useDateRange();
  const { user } = useAuth();
  const { data: me } = useMyProfile();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const identity = hero ? pageIdentityFor(pathname) : null;
  return (
    <>
      {/* A control bar, not a header. The title and subtitle used to live
          here and are now the hero's directly below — the same words twice,
          one above the other. `title`/`subtitle` are still props because
          this is where the hero gets them; they just aren't drawn twice.
          With the heading gone the date range moves up beside the search
          rather than leaving an empty first row. */}
      <div className="glass-header sticky top-8 z-20 border-b px-4 py-2.5 md:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3 pl-10 md:pl-0">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {showDateRange && (
              <>
                <DateRangePicker value={range} onChange={setRange} />
                <CurrencySelector />
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            {/* Opens the real Cmd+K command palette (leads/clients/content/
              metrics search + page nav) rather than owning a second, parallel
              search implementation — this box used to submit to a hardcoded
              /payments route no matter what was typed. */}
            <button
              type="button"
              onClick={() => openCommandPalette()}
              className="relative hidden h-9 w-80 items-center rounded-full border border-border bg-input pl-9 pr-2 text-xs text-muted-foreground outline-none transition-all hover:border-ring/40 md:flex"
            >
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <span className="truncate">Search leads, metrics, clients, content…</span>
              <span className="badge-glass ml-auto shrink-0 text-3xs normal-case tracking-normal">
                ⌘K
              </span>
            </button>
            <CustomizeToggle />
            <Button variant="ghost" size="icon" className="relative h-8 w-8 hidden sm:inline-flex">
              <Bell className="h-4 w-4" />
            </Button>
            <ThemeToggle />
            <Button asChild variant="ghost" size="icon" className="h-8 w-8 hidden sm:inline-flex">
              <Link to="/settings" aria-label="Settings">
                <Settings className="h-4 w-4" />
              </Link>
            </Button>
            {/* The signed-in identity belongs in the top bar, not only at the
              foot of an expanded sidebar that is collapsed most of the time. */}
            <Link to="/settings" aria-label="Account" className="hidden shrink-0 sm:block">
              <AvatarInitials
                name={me?.displayName ?? user?.email ?? "?"}
                photoUrl={me?.photoUrl}
                size="sm"
              />
            </Link>
          </div>
        </div>
      </div>
      {/* The hero sits OUTSIDE the sticky bar above — inside it, it would
        stick to the top of the viewport and follow the page down. Title and
        subtitle are the bar's own, so there is no second copy to keep in
        step; the registry only supplies which module this is and its mark. */}
      {identity && (
        <div className="px-4 pt-4 md:px-6">
          <PageHero
            eyebrow={identity.eyebrow}
            title={title}
            subtitle={subtitle}
            icon={<identity.icon className="h-6 w-6" />}
          />
        </div>
      )}
    </>
  );
}

/** Global display-currency selector (B — currency architecture). Persistent across
 *  navigation via useDisplayCurrency's localStorage-backed context; USD stays the
 *  canonical stored value everywhere, this only controls presentation. */
export function CurrencySelector() {
  const { currency, setCurrency } = useDisplayCurrency();
  return (
    <Select
      value={currency}
      onValueChange={(v) => setCurrency(v as (typeof DISPLAY_CURRENCIES)[number])}
    >
      <SelectTrigger className="h-8 w-[4.5rem] text-xs" aria-label="Display currency">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {DISPLAY_CURRENCIES.map((c) => (
          <SelectItem key={c} value={c} className="text-xs">
            {c}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function ThemeToggle() {
  const { theme, toggle } = useTheme();
  return (
    <Button
      variant="ghost"
      size="icon"
      className="h-8 w-8"
      onClick={toggle}
      aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
    >
      {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </Button>
  );
}

/** Admins: switch the page into Customize mode, where every card and
 *  section can be hidden or brought back in place. */
function CustomizeToggle() {
  const cardLayout = useCardLayout();
  const page = useRouterState({ select: (st) => st.location.pathname });
  if (!cardLayout?.canCustomize) return null;
  const on = cardLayout.customizing;
  const reordered = Object.keys(cardLayout.layout.cardOrder[pageKey(page)] ?? {}).length > 0;
  return (
    <>
      {on && (
        <span className="hidden text-2xs text-muted-foreground lg:inline">
          Drag a card onto another to move it
        </span>
      )}
      {on && reordered && (
        <Button
          variant="ghost"
          size="sm"
          className="h-8 gap-1.5"
          title="Put this page's cards back in their original order"
          onClick={() => cardLayout.resetOrder(page)}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Reset order</span>
        </Button>
      )}
      <Button
        variant={on ? "default" : "outline"}
        size="sm"
        className="h-8 gap-1.5"
        title={on ? "Done customizing" : "Customize this page"}
        onClick={() => cardLayout.setCustomizing(!on)}
      >
        {on ? <Check className="h-3.5 w-3.5" /> : <SlidersHorizontal className="h-3.5 w-3.5" />}
        <span className="hidden sm:inline">{on ? "Done" : "Customize"}</span>
      </Button>
    </>
  );
}
