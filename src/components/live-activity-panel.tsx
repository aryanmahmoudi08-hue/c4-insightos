import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  Activity,
  BadgeDollarSign,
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
import { useDisplayTimezone } from "@/hooks/use-display-timezone";
import { useResourcePermissions } from "@/hooks/use-resource-permission";
import {
  PANEL_MAX,
  PANEL_MIN,
  useLiveActivity,
  useLiveActivityAllowed,
  useLiveActivityPanel,
} from "@/hooks/use-live-activity";
import {
  dayLabel,
  sinceLabel,
  type ActivityGroup,
  type ActivityItem,
  type ActivityTone,
} from "@/lib/live-activity";
import { cn } from "@/lib/utils";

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

const FILTERS: { value: ActivityGroup | "all"; label: string }[] = [
  { value: "all", label: "All" },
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
  const [filter, setFilter] = useState<ActivityGroup | "all">("all");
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
      const el = document.activeElement;
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      panel.setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel.open]);

  const shown = useMemo(
    () => (items ?? []).filter((i) => filter === "all" || i.group === filter),
    [items, filter],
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
                  />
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
    </aside>
  );
}

function Row({
  item,
  when,
  exact,
  money,
  fresh,
}: {
  item: ActivityItem;
  when: string;
  exact: string;
  money: (cents: number) => string;
  fresh: boolean;
}) {
  const Icon = ICONS[item.kind] ?? Activity;
  const amountTone =
    item.amountKind === "cash"
      ? item.tone === "bad"
        ? "text-destructive"
        : "text-spectrum-hot"
      : "text-foreground";
  return (
    <li
      className={cn(
        "flex gap-3 px-4 py-2.5 transition-colors duration-700",
        fresh ? "bg-accent/[0.08]" : "hover:bg-muted/40",
      )}
    >
      <span
        className={cn(
          "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md",
          TONE_CHIP[item.tone ?? "none"],
        )}
        aria-hidden
      >
        <Icon className="h-3.5 w-3.5" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <p className="min-w-0 text-xs font-medium">
            {item.title}
            {item.amountCents != null && (
              <span className={cn("ml-1.5 tabular-nums", amountTone)}>
                {money(item.amountCents)}
                {item.amountKind === "contract" && (
                  <span className="ml-1 font-normal text-muted-foreground">contract</span>
                )}
              </span>
            )}
          </p>
          <time
            dateTime={item.at}
            title={exact}
            className="shrink-0 text-3xs tabular-nums text-muted-foreground"
          >
            {when}
          </time>
        </div>
        {item.who && <p className="truncate text-2xs text-foreground/85">{item.who}</p>}
        {item.detail && (
          <p className="mt-0.5 text-3xs leading-snug text-muted-foreground">{item.detail}</p>
        )}
      </div>
    </li>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <p className="px-4 py-8 text-center text-2xs leading-relaxed text-muted-foreground">
      {children}
    </p>
  );
}
