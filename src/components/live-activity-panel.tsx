import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  Activity,
  BadgeDollarSign,
  ChevronDown,
  CreditCard,
  Hand,
  MessageSquare,
  UserRound,
  CalendarCheck,
  CalendarClock,
  CalendarPlus,
  CalendarX,
  ClipboardCheck,
  Clock,
  FileText,
  GripVertical,
  Handshake,
  Hourglass,
  ShieldAlert,
  Undo2,
  UserPlus,
  X,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { useMoney } from "@/hooks/use-money";
import { useCurrentOrg } from "@/hooks/use-auth";
import { useDisplayTimezone } from "@/hooks/use-display-timezone";
import { useResourcePermissions } from "@/hooks/use-resource-permission";
import {
  PANEL_MAX,
  PANEL_MIN,
  useActivityActions,
  useActivityContext,
  useClaimers,
  useLiveActivity,
  useLiveActivityAllowed,
  useLiveActivityPanel,
  useWideScreen,
} from "@/hooks/use-live-activity";
import {
  dayLabel,
  itemLinks,
  needsAction,
  sinceLabel,
  type ActivityContext,
  type ActivityGroup,
  type ActivityHandle,
  type LeadHolder,
  type ActivityItem,
  type ActivityTone,
} from "@/lib/live-activity";
import { cn } from "@/lib/utils";
import { LeadPopup } from "@/components/lead-popup";

const ICONS: Record<string, LucideIcon> = {
  "payment.collected": BadgeDollarSign,
  "payment.failed": XCircle,
  "payment.refunded": Undo2,
  "payment.disputed": ShieldAlert,
  "call.closed_won": Handshake,
  "call.booked": CalendarPlus,
  "call.confirmed": CalendarCheck,
  "call.rescheduled": CalendarClock,
  "call.cancelled": CalendarX,
  "lead.application_submitted": FileText,
  "lead.applied_not_booked": Hourglass,
  "lead.unworked": Clock,
  "lead.opt_in": UserPlus,
  "onboarding.submitted": ClipboardCheck,
};

const TONE_CHIP: Record<NonNullable<ActivityTone> | "none", string> = {
  good: "bg-success/[0.12] text-success",
  bad: "bg-destructive/[0.12] text-destructive",
  warn: "bg-warning/[0.12] text-warning",
  none: "bg-muted text-muted-foreground",
};

type Filter = ActivityGroup | "all" | "action";
const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "action", label: "Needs action" },
  { value: "money", label: "Money" },
  { value: "calls", label: "Calls" },
  { value: "leads", label: "Leads" },
];

/** Top-bar button that opens the panel, with a count of what's new since
 *  it was last open. */
export function LiveActivityToggle() {
  const allowed = useLiveActivityAllowed();
  const panel = useLiveActivityPanel();
  const { data: items } = useLiveActivity(allowed, panel.open);
  if (!allowed) return null;
  const unseen = panel.open
    ? 0
    : (items ?? []).filter((i) => !panel.seenAt || i.at > panel.seenAt).length;
  return (
    <button
      type="button"
      onClick={panel.toggle}
      aria-pressed={panel.open}
      aria-label={unseen ? `Live activity, ${unseen} new` : "Live activity"}
      className={cn(
        "ml-auto flex items-center gap-1.5 rounded-md px-2 py-0.5 text-3xs font-medium transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        panel.open
          ? "bg-accent/15 text-accent"
          : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      <Activity className="h-3 w-3" />
      <span className="hidden sm:inline">Live activity</span>
      {unseen > 0 && (
        <span className="min-w-4 rounded-full bg-accent px-1 text-center text-[10px] font-semibold leading-4 text-accent-foreground tabular-nums">
          {unseen > 99 ? "99+" : unseen}
        </span>
      )}
    </button>
  );
}

/**
 * Right-hand Live activity panel: applications, bookings, cancellations,
 * payments, failed payments, refunds and opt-ins as they happen, with their
 * times. Drag its left edge to resize; it remembers its width and whether
 * it was open. Beside the page on wide screens, over it on smaller ones.
 */
export function LiveActivityPanel() {
  const allowed = useLiveActivityAllowed();
  const panel = useLiveActivityPanel();
  const { data: items, isLoading, isError, dataUpdatedAt } = useLiveActivity(allowed, panel.open);
  const { timezone } = useDisplayTimezone();
  const money = useMoney();
  const { getPerm } = useResourcePermissions();
  const [filter, setFilter] = useState<Filter>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  // The same lead pop-up the Leads page and Inbox open.
  const [popupLead, setPopupLead] = useState<string | null>(null);
  const { data: ctx } = useActivityContext(items, allowed && panel.open);
  const actions = useActivityActions();
  const wide = useWideScreen();
  const { data: org } = useCurrentOrg();
  const orgId = (org as { org_id?: string } | undefined)?.org_id ?? ctx?.orgId;
  const { data: claimers } = useClaimers(orgId, allowed && panel.open && !!ctx?.canAssign);
  const handles = useMemo(
    () => new Map((ctx?.handles ?? []).map((h) => [h.itemKey, h])),
    [ctx?.handles],
  );
  // Still waiting on someone: a problem nobody has said they're on, or a new
  // lead nobody holds yet.
  const waiting = (i: ActivityItem) => {
    if (!needsAction(i) || handles.has(i.id)) return false;
    if (i.group === "leads" && i.leadId) {
      const h = ctx?.leads[i.leadId];
      if (h && (h.state === "holding" || h.state === "owned" || h.state === "dm")) return false;
    }
    return true;
  };
  const waitingCount = (items ?? []).filter(waiting).length;
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const [now, setNow] = useState(() => new Date());
  // What arrived while the panel was open gets a brief highlight.
  const seenIds = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());

  // Keep "4m ago" honest without refetching.
  useEffect(() => {
    if (!panel.open) return;
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, [panel.open]);
  useEffect(() => setNow(new Date()), [dataUpdatedAt]);

  useEffect(() => {
    if (!items) return;
    if (seenIds.current) {
      const arrived = items.filter((i) => !seenIds.current!.has(i.id)).map((i) => i.id);
      if (arrived.length) {
        setFresh(new Set(arrived));
        const t = setTimeout(() => setFresh(new Set()), 6_000);
        seenIds.current = new Set(items.map((i) => i.id));
        return () => clearTimeout(t);
      }
    }
    seenIds.current = new Set(items.map((i) => i.id));
  }, [items]);

  // Esc closes it, unless focus is in a field.
  useEffect(() => {
    if (!panel.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (document.querySelector('[role="dialog"]')) return;
      const el = document.activeElement;
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      panel.setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel.open]);

  const shown = useMemo(
    () =>
      (items ?? []).filter((i) =>
        filter === "all" ? true : filter === "action" ? waiting(i) : i.group === filter,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, filter, handles, ctx?.leads],
  );
  const days = useMemo(() => {
    const out: { label: string; items: ActivityItem[] }[] = [];
    for (const i of shown) {
      const label = dayLabel(i.at, now, timezone);
      const last = out[out.length - 1];
      if (last?.label === label) last.items.push(i);
      else out.push({ label, items: [i] });
    }
    return out;
  }, [shown, now, timezone]);

  if (!allowed || !panel.open) return null;
  const width = dragWidth ?? panel.width;

  const startDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    let latest = panel.width;
    const move = (ev: PointerEvent) => {
      latest = Math.min(PANEL_MAX, Math.max(PANEL_MIN, window.innerWidth - ev.clientX));
      setDragWidth(latest);
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      panel.setWidth(latest);
      setDragWidth(null);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };

  return (
    <aside
      aria-label="Live activity"
      style={{ ["--panel-w" as string]: `${width}px` }}
      className={cn(
        "fixed inset-y-0 right-0 z-40 flex w-full flex-col border-l border-border bg-background/95 shadow-2xl backdrop-blur-md sm:w-[var(--panel-w)]",
        dragWidth == null && "transition-[width] duration-150",
      )}
    >
      {/* Resize handle: drag, or arrow keys when focused. */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize Live activity"
        aria-valuemin={PANEL_MIN}
        aria-valuemax={PANEL_MAX}
        aria-valuenow={width}
        tabIndex={0}
        onPointerDown={startDrag}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") panel.setWidth(panel.width + 24);
          if (e.key === "ArrowRight") panel.setWidth(panel.width - 24);
        }}
        className="group absolute inset-y-0 -left-1.5 hidden w-3 cursor-col-resize touch-none items-center justify-center focus-visible:outline-none sm:flex"
      >
        <span className="h-full w-px bg-transparent transition-colors group-hover:bg-accent/60 group-focus-visible:bg-accent" />
        <GripVertical className="absolute h-4 w-4 rounded-sm bg-background text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
      </div>

      <header className="flex items-start justify-between gap-3 border-b border-border px-4 pb-3 pt-3.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="status-dot ticker-pulse text-spectrum-hot" aria-hidden />
            <h2 className="text-sm font-semibold">Live activity</h2>
          </div>
          <p className="mt-0.5 text-3xs text-muted-foreground">
            Last 7 days · updates every 20 seconds
          </p>
        </div>
        <button
          type="button"
          onClick={() => panel.setOpen(false)}
          aria-label="Close Live activity"
          className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="h-4 w-4" />
        </button>
      </header>

      <div
        role="radiogroup"
        aria-label="Show"
        className="flex gap-1 border-b border-border px-3 py-2"
      >
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            role="radio"
            aria-checked={filter === f.value}
            onClick={() => setFilter(f.value)}
            className={cn(
              "rounded-md px-2.5 py-1 text-2xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              filter === f.value
                ? "bg-muted text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {f.label}
            {f.value === "action" && waitingCount > 0 && (
              <span className="ml-1 rounded-full bg-warning/15 px-1.5 text-[10px] tabular-nums text-warning">
                {waitingCount}
              </span>
            )}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {isLoading ? (
          <Note>Loading…</Note>
        ) : isError ? (
          <Note>Couldn't load activity. It will try again in a few seconds.</Note>
        ) : days.length === 0 ? (
          <Note>
            {filter === "all"
              ? "Nothing in the last 7 days yet. Applications, bookings, payments and new leads show up here as they happen."
              : filter === "action"
                ? "Nothing waiting on anyone. Every problem has someone on it."
                : "Nothing of this kind in the last 7 days."}
          </Note>
        ) : (
          days.map((d) => (
            <section key={d.label} aria-label={d.label}>
              <h3 className="sticky top-0 z-10 bg-background/95 px-4 pb-1 pt-3 text-3xs font-medium uppercase tracking-wider text-muted-foreground backdrop-blur">
                {d.label}
              </h3>
              <ol className="pb-1">
                {d.items.map((i) => (
                  <Row
                    key={i.id}
                    item={i}
                    when={sinceLabel(i.at, now, timezone)}
                    exact={new Date(i.at).toLocaleString("en-US", {
                      timeZone: timezone,
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                    money={money}
                    fresh={fresh.has(i.id)}
                    expanded={openId === i.id}
                    onToggle={() => setOpenId((o) => (o === i.id ? null : i.id))}
                    handle={handles.get(i.id) ?? null}
                    holder={i.leadId ? (ctx?.leads[i.leadId] ?? null) : null}
                    waiting={waiting(i)}
                    me={ctx?.me ?? null}
                  >
                    <ItemActions
                      item={i}
                      ctx={ctx ?? null}
                      orgId={orgId}
                      handle={handles.get(i.id) ?? null}
                      holder={i.leadId ? (ctx?.leads[i.leadId] ?? null) : null}
                      claimers={claimers ?? []}
                      actions={actions}
                      onNavigate={() => {
                        if (!wide) panel.setOpen(false);
                      }}
                      onOpenLead={setPopupLead}
                    />
                  </Row>
                ))}
              </ol>
            </section>
          ))
        )}
      </div>

      {getPerm("events").can_view && (
        <footer className="border-t border-border px-4 py-2.5 text-3xs">
          <Link to="/events" className="text-accent hover:underline">
            Full event stream
          </Link>
        </footer>
      )}
      {orgId && <LeadPopup orgId={orgId} leadId={popupLead} onClose={() => setPopupLead(null)} />}
    </aside>
  );
}

function Row({
  item,
  when,
  exact,
  money,
  fresh,
  expanded,
  onToggle,
  handle,
  holder,
  waiting,
  me,
  children,
}: {
  item: ActivityItem;
  when: string;
  exact: string;
  money: (cents: number) => string;
  fresh: boolean;
  expanded: boolean;
  onToggle: () => void;
  handle: ActivityHandle | null;
  holder: LeadHolder | null;
  waiting: boolean;
  me: string | null;
  children: ReactNode;
}) {
  const Icon = ICONS[item.kind] ?? Activity;
  const amountTone =
    item.amountKind === "cash"
      ? item.tone === "bad"
        ? "text-destructive"
        : "text-spectrum-hot"
      : "text-foreground";
  const panelId = `activity-${item.id}`;
  return (
    <li
      className={cn(
        "border-l-2 transition-colors duration-700",
        expanded ? "border-accent bg-muted/40" : "border-transparent",
        fresh && !expanded && "bg-accent/[0.08]",
      )}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        aria-controls={panelId}
        className="flex w-full gap-3 px-4 py-2.5 text-left hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none"
      >
        <span
          className={cn(
            "relative mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md",
            TONE_CHIP[item.tone ?? "none"],
          )}
          aria-hidden
        >
          <Icon className="h-3.5 w-3.5" />
          {waiting && (
            <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-warning ring-2 ring-background" />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 text-xs font-medium">
              {item.title}
              {item.amountCents != null && (
                <span className={cn("ml-1.5 tabular-nums", amountTone)}>
                  {money(item.amountCents)}
                  {item.amountKind === "contract" && (
                    <span className="ml-1 font-normal text-muted-foreground">contract</span>
                  )}
                </span>
              )}
            </span>
            <span className="flex shrink-0 items-center gap-1">
              <time
                dateTime={item.at}
                title={exact}
                className="text-3xs tabular-nums text-muted-foreground"
              >
                {when}
              </time>
              <ChevronDown
                className={cn(
                  "h-3 w-3 text-muted-foreground transition-transform",
                  expanded && "rotate-180",
                )}
                aria-hidden
              />
            </span>
          </span>
          {item.who && (
            <span className="block truncate text-2xs text-foreground/85">{item.who}</span>
          )}
          {item.detail && (
            <span className="mt-0.5 block text-3xs leading-snug text-muted-foreground">
              {item.detail}
            </span>
          )}
          {(handle || (item.group === "leads" && holder && holder.state !== "open")) && (
            <span className="mt-1 flex flex-wrap gap-1">
              {handle && (
                <span className="inline-flex items-center gap-1 rounded-full bg-accent/12 px-1.5 py-px text-[10px] font-medium text-accent">
                  <Hand className="h-2.5 w-2.5" />
                  {handle.userId === me ? "You're on it" : `${handle.name} is on it`}
                </span>
              )}
              {item.group === "leads" && holder && holder.state !== "open" && (
                <span className="inline-flex items-center gap-1 rounded-full bg-muted px-1.5 py-px text-[10px] text-muted-foreground">
                  <UserRound className="h-2.5 w-2.5" />
                  {holderLabel(holder, me)}
                </span>
              )}
            </span>
          )}
        </span>
      </button>
      {expanded && (
        <div id={panelId} className="pb-3 pl-14 pr-4">
          {children}
        </div>
      )}
    </li>
  );
}

function holderLabel(h: LeadHolder, me: string | null): string {
  const who = h.userId && h.userId === me ? "You" : (h.name ?? "A teammate");
  if (h.state === "holding") return `${who} claimed it`;
  if (h.state === "expired") return `${who}'s claim ran out`;
  if (h.state === "dm") return `${h.name ?? "A DM setter"}'s DM lead`;
  return h.userId === me ? "Your lead" : `${who}'s lead`;
}

const HINTS: Record<string, string> = {
  "call.cancelled": "Text or email them from the conversation to get a new time booked.",
  "call.rescheduled": "Worth a quick confirm so the new time holds.",
  "payment.failed": "Open Payments to see the plan and follow up on the charge.",
  "payment.disputed": "The dispute's details and deadline are on the payment.",
  "payment.refunded": "Check the client's plan in Payments.",
  "lead.applied_not_booked": "Send them the booking link from the conversation.",
  "lead.unworked": "Nobody has reached out yet. Claim it or hand it to a rep.",
  "lead.opt_in": "New lead. First touch wins.",
  "lead.application_submitted": "Applied. Reach out while it's fresh.",
};

const actionBtn =
  "inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-2xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

function ItemActions({
  item,
  ctx,
  orgId,
  handle,
  holder,
  claimers,
  actions,
  onNavigate,
  onOpenLead,
}: {
  item: ActivityItem;
  ctx: ActivityContext | null;
  orgId: string | undefined;
  handle: ActivityHandle | null;
  holder: LeadHolder | null;
  claimers: { userId: string; name: string }[];
  actions: ReturnType<typeof useActivityActions>;
  onNavigate: () => void;
  onOpenLead: (leadId: string) => void;
}) {
  const links = itemLinks(item);
  const mine = !!handle && handle.userId === ctx?.me;
  const isLead = item.group === "leads" && !!item.leadId;
  const canClaim =
    isLead && !!ctx?.canClaim && (!holder || holder.state === "open" || holder.state === "expired");
  const canAssign = isLead && !!ctx?.canAssign && holder?.state !== "dm";
  const hint = HINTS[item.kind];

  return (
    <div className="space-y-2.5">
      {hint && <p className="text-3xs leading-snug text-muted-foreground">{hint}</p>}
      <div className="flex flex-wrap gap-1.5">
        {links.thread && (
          <Link
            to="/inbox"
            search={{ view: undefined, lead: links.thread }}
            onClick={onNavigate}
            className={actionBtn}
          >
            <MessageSquare className="h-3 w-3" /> Conversation
          </Link>
        )}
        {links.record && (
          <button type="button" onClick={() => onOpenLead(links.record!)} className={actionBtn}>
            <UserRound className="h-3 w-3" /> Lead
          </button>
        )}
        {links.payments && (
          <Link
            to="/payments"
            search={{ client: links.payments.client, q: links.payments.q }}
            onClick={onNavigate}
            className={actionBtn}
          >
            <CreditCard className="h-3 w-3" /> Payments
          </Link>
        )}
        {canClaim && orgId && (
          <button
            type="button"
            className={cn(actionBtn, "border-accent/50 text-accent")}
            disabled={actions.claimLead.isPending}
            onClick={() => actions.claimLead.mutate({ orgId, leadId: item.leadId! })}
          >
            <UserRound className="h-3 w-3" /> Claim lead
          </button>
        )}
        {ctx && (!handle || mine || ctx.canAssign) && (
          <button
            type="button"
            aria-pressed={!!handle}
            className={cn(actionBtn, handle ? "border-accent/50 bg-accent/10 text-accent" : "")}
            disabled={actions.handle.isPending}
            onClick={() => actions.handle.mutate({ itemKey: item.id, on: !handle })}
          >
            <Hand className="h-3 w-3" />
            {!handle ? "I'm on it" : mine ? "Let it go" : `Clear ${handle.name}`}
          </button>
        )}
      </div>
      {canAssign && orgId && claimers.length > 0 && (
        <label className="flex items-center gap-2 text-3xs text-muted-foreground">
          <span className="shrink-0">Hand to</span>
          <select
            className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-2xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            value=""
            disabled={actions.assignLead.isPending}
            onChange={(e) => {
              const to = claimers.find((c) => c.userId === e.target.value);
              if (to)
                actions.assignLead.mutate({
                  orgId,
                  leadId: item.leadId!,
                  toUserId: to.userId,
                  name: to.name,
                });
            }}
          >
            <option value="" disabled>
              {holder?.userId ? "Someone else…" : "Pick a setter or dialer…"}
            </option>
            {claimers
              .filter((c) => c.userId !== holder?.userId)
              .map((c) => (
                <option key={c.userId} value={c.userId}>
                  {c.name}
                </option>
              ))}
          </select>
        </label>
      )}
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <p className="px-4 py-8 text-center text-2xs leading-relaxed text-muted-foreground">
      {children}
    </p>
  );
}
