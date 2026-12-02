import { DemoEditableValue } from "@/components/demo-editable-value";
import type { CSSProperties, ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, Eye, EyeOff, Minus, PlugZap } from "lucide-react";
import { Link, useRouterState } from "@tanstack/react-router";
import { useCardLayout } from "@/hooks/use-card-layout";
import { cardSource, isCardHidden, isUnavailableValue } from "@/lib/card-layout";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { InteractiveSparkline } from "@/components/interactive-sparkline";
import { useCountUp } from "@/hooks/use-count-up";
import { metricIconFor } from "@/lib/metric-icons";
import { SPECTRUM_VAR, type SpectrumPosition, type KpiEmphasis } from "@/lib/spectrum";

type Tone = "default" | "success" | "warning" | "destructive" | "accent";

const TONE_TEXT: Record<Tone, string> = {
  default: "text-foreground",
  success: "text-[color:var(--color-success)]",
  warning: "text-[color:var(--color-warning)]",
  destructive: "text-destructive",
  accent: "text-accent",
};

// Gradient KPI cards derive their color from whichever of `accentColor`/
// `spectrum`/`tone` the card already passes (in that priority — same
// priority `accent` below already uses) — no separate color prop to keep in
// sync. "default" tone has no real semantic hue, so `emphasis` on a card
// with none of the three set is a deliberate no-op, not an arbitrary color.
const TONE_TO_VAR: Partial<Record<Tone, string>> = {
  success: "var(--success)",
  warning: "var(--warning)",
  destructive: "var(--destructive)",
  accent: "var(--accent)",
};

/**
 * Canonical InsightOS metric tile — the single visual source of truth for
 * every KPI surface in the app (StatCard -> KpiCard -> here, KpiBand ->
 * KpiCard -> here).
 *
 * Anatomy, as of the 2026-10 revamp:
 *
 *   ┌──────────────────────────────────────┐
 *   │ [◆]  LABEL                   ↑ 12%   │   chip + label  ·  delta pill
 *   │                                      │
 *   │  $58,800                             │   the figure
 *   │  vs $52,400 prior                    │   supporting line
 *   │ ╱‾╲____________________________╱‾╲   │   full-bleed series
 *   └──────────────────────────────────────┘
 *
 * Three deliberate choices:
 *  - the accent lives in the icon chip and the series, never in the figure
 *    itself, so a row of cards is scannable by colour without any number
 *    being tinted into meaning it doesn't have;
 *  - the series bleeds to all three edges rather than sitting in an inset
 *    box, which is what stops a dense grid reading as cards-inside-cards;
 *  - a tile with no daily series gets a flat accent rule on its bottom edge
 *    instead of a plotted line. The rule carries no value — it keeps the
 *    row's rhythm without inventing a shape for data that doesn't exist.
 *    The "no daily series" caption stays, so the absence is still stated.
 *
 * `emphasis` opts a card into the gradient-KPI-card treatment ("subtle" or
 * "strong" — see kpiGradient() in spectrum.ts) instead of the plain --card
 * surface every card uses by default. It derives its color from whichever
 * of `spectrum`/`tone` the card already passes, so there's no second color
 * prop to keep in sync — omit it (the default) and nothing changes. Reserve
 * it for the 1-3 genuinely top-tier metrics on a page; the scarcity is what
 * makes a colored card read as important.
 */
export function MetricCard({
  label,
  value,
  subLabel,
  supporting,
  icon,
  tone = "default",
  spectrum,
  accentColor,
  emphasis,
  deltaPct,
  trend,
  spark,
  sparkLabels,
  sparkVariant = "line",
  seriesNote = true,
  chart,
  numericValue,
  format,
  unavailable = false,
  onClick,
  className,
}: {
  label: string;
  value: ReactNode;
  subLabel?: ReactNode;
  supporting?: ReactNode;
  icon?: ReactNode;
  tone?: Tone;
  spectrum?: SpectrumPosition;
  accentColor?: string;
  emphasis?: KpiEmphasis;
  deltaPct?: number;
  trend?: ReactNode;
  spark?: number[];
  sparkLabels?: string[];
  sparkVariant?: "line" | "bar";
  /** Whether a tile with no daily series says so in words.
   *
   * True everywhere by default: on a page where some tiles plot and others
   * don't, the absence is information and gets stated. Set false only on a
   * surface where NO tile has a series and none is implied — Home's
   * snapshot counts — where repeating the same caption on every card is
   * noise rather than honesty. The accent rule still marks the absence; the
   * page just stops saying it six times. */
  seriesNote?: boolean;
  chart?: ReactNode;
  numericValue?: number;
  format?: (n: number) => string;
  /** `value` is an unavailable-state phrase ("Not tracked"), not a figure —
   * renders it at status scale so an absence of data doesn't out-shout the
   * real numbers beside it, and keeps the card the same height as its row. */
  unavailable?: boolean;
  onClick?: () => void;
  className?: string;
}) {
  const cardLayout = useCardLayout();
  const page = useRouterState({ select: (st) => st.location.pathname });
  // An absence phrase passed as the value ("Not tracked") is treated as an
  // unavailable state even when the call site didn't say so.
  unavailable = unavailable || isUnavailableValue(value);
  const source = unavailable ? cardSource(label) : null;
  const sourceConnected = !!source && !!cardLayout?.connected.has(source.integration);
  const hidden = !!cardLayout && isCardHidden(cardLayout.layout, page, label);
  const customizing = !!cardLayout?.customizing;
  // Nothing to drill into on a card with no data; it also keeps the Connect
  // link from being nested inside a button.
  if (unavailable) onClick = undefined;
  const hasDelta = deltaPct !== undefined && Number.isFinite(deltaPct);
  const up = hasDelta && deltaPct > 0.5;
  const down = hasDelta && deltaPct < -0.5;
  const DeltaIcon = up ? ArrowUpRight : down ? ArrowDownRight : Minus;
  const animated = useCountUp(numericValue ?? 0);
  const display: ReactNode =
    numericValue !== undefined ? (format ? format(animated) : Math.round(animated)) : value;
  const accent = accentColor ?? (spectrum ? SPECTRUM_VAR[spectrum] : undefined);
  const sparkColor =
    accent ??
    (up ? "var(--color-success)" : down ? "var(--destructive)" : "var(--muted-foreground)");
  // The chip and the bottom rule share one colour with the series, so a
  // card's accent is stated once per card rather than three times in three
  // slightly different values.
  const chipColor = accent ?? TONE_TO_VAR[tone] ?? "var(--muted-foreground)";
  // Separate from `accent` above (which intentionally leaves tone-only cards
  // with no spark color override) — the gradient explicitly also honors
  // `tone`, since a card styled tone="destructive" etc. with no spectrum is
  // exactly the kind of card `emphasis` should still be able to color.
  // Every tile gets a chip, whether or not its call site passes an icon —
  // the chip is the thing that makes a grid of cards scannable, and
  // threading an `icon` prop through several hundred call sites to get one
  // is not a trade worth making. An explicit `icon` always wins.
  const FallbackIcon = metricIconFor(label);
  const mark = icon ?? <FallbackIcon className="h-3.5 w-3.5" />;
  const gradientColor = accent ?? TONE_TO_VAR[tone];
  // `emphasis` (gradient cards) is retired in the Ledger system: every card
  // is the same flat surface. The prop stays so call sites keep compiling.
  void emphasis;
  void seriesNote;
  void gradientColor;

  const generatedTrend = hasDelta ? (
    <span
      className="delta-pill"
      style={
        {
          "--pill-color": up
            ? "var(--color-success)"
            : down
              ? "var(--destructive)"
              : "var(--muted-foreground)",
        } as CSSProperties
      }
    >
      <DeltaIcon className="h-3 w-3" />
      {Math.abs(deltaPct).toFixed(0)}%
    </span>
  ) : undefined;
  // A caller-supplied `trend` is already its own styled element (KpiBand
  // builds one with its own invert-aware colouring), so it is wrapped in the
  // pill shell rather than replaced by it.
  const badge = trend ? <span className="delta-pill">{trend}</span> : generatedTrend;
  const secondary = supporting ?? subLabel;
  // The generated delta only repeats in the supporting line when the pill is
  // showing something else — otherwise the same percentage appeared twice on
  // one card, two lines apart.
  const comparison =
    secondary || (hasDelta && trend) ? (
      <>
        {hasDelta && trend && generatedTrend}
        {hasDelta && trend && secondary && <span className="mx-1">·</span>}
        {secondary}
      </>
    ) : null;

  const series =
    chart ??
    (spark && spark.length > 1 ? (
      <div className="h-16 w-full">
        <InteractiveSparkline
          data={spark}
          labels={sparkLabels}
          variant={sparkVariant}
          width={240}
          height={64}
          stroke={sparkColor}
          fill={sparkColor}
          strokeWidth={1.75}
        />
      </div>
    ) : null);

  const content = (
    <>
      <div className="flex items-start justify-between gap-2.5 px-4 pt-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="metric-chip" aria-hidden>
            {mark}
          </span>
          <span className="min-w-0 break-words text-[13px] font-medium leading-snug text-muted-foreground">
            {label}
          </span>
        </div>
        {badge}
      </div>

      <div className="px-4 pb-3 pt-2.5">
        <div
          className={cn(
            // The canonical numeric treatment app-wide is font-sans (Geist,
            // same as body text) + tabular-nums, not font-mono; this is the
            // single shared component every KpiCard/KpiBand headline value
            // renders through, so fixing it here is the one place that
            // standardizes every KPI surface in the app.
            "min-w-0 font-sans font-semibold",
            // An unavailable state is prose, not a figure: drop the numeric
            // treatment (tabular-nums/tight tracking) and the hero scale.
            unavailable
              ? "text-base font-medium leading-snug text-muted-foreground"
              : "text-[1.5rem] leading-[1.1] tabular-nums tracking-[-0.02em] sm:text-[1.75rem]",
            unavailable ? undefined : tone === "default" ? "text-foreground" : TONE_TEXT[tone],
          )}
        >
          {/* Every KpiCard / StatCard / KpiBand headline value renders
              through here, so wrapping once makes the whole app's KPI
              surface editable under Mock Data — and only under Mock Data.
              DemoEditableValue is a pass-through when demoMode is off, so
              a real workspace renders exactly what it rendered before. An
              unavailable state ("Not tracked") is prose rather than a
              figure and stays unedited. */}
          {unavailable ? display : <DemoEditableValue label={label}>{display}</DemoEditableValue>}
        </div>
        {comparison && (
          <div className="mt-1.5 flex items-center text-2xs leading-tight text-muted-foreground">
            {comparison}
          </div>
        )}
        {source &&
          (sourceConnected ? (
            <div className="mt-2 text-2xs text-muted-foreground">
              {source.label} is connected — waiting for data.
            </div>
          ) : (
            <Link
              to="/integrations"
              search={{ connect: source.integration } as never}
              className="mt-2.5 inline-flex h-7 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
            >
              <PlugZap className="h-3.5 w-3.5" />
              Connect {source.label}
            </Link>
          ))}
      </div>

      <div className="mt-auto">
        {/* No series → the card simply ends; nothing is drawn in its place. */}
        {series ?? <div className="pb-1" />}
      </div>
    </>
  );

  // Hidden cards render nothing, except while an admin is customizing the
  // page, when they show faded with a Show control.
  if (hidden && !customizing) return null;

  const controls = customizing && cardLayout && (
    <div className="absolute bottom-2 right-2 z-10 flex gap-1">
      {hidden ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            // Undo whichever hide applies: this page first, then everywhere.
            const hiddenHere = isCardHidden(
              { ...cardLayout.layout, hiddenEverywhere: [], hiddenIntegrations: [] },
              page,
              label,
            );
            cardLayout.hideCard(page, label, hiddenHere ? "page" : "everywhere");
          }}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2 text-xs hover:bg-muted"
        >
          <Eye className="h-3.5 w-3.5" /> Show
        </button>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              onClick={(e) => e.stopPropagation()}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2 text-xs hover:bg-muted"
            >
              <EyeOff className="h-3.5 w-3.5" /> Hide
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => cardLayout.hideCard(page, label, "page")}>
              Hide on this page
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => cardLayout.hideCard(page, label, "everywhere")}>
              Hide on every page
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );

  const classes = cn(
    "metric-card group w-full text-left",
    onClick && !customizing && "cursor-pointer",
    hidden && "opacity-45",
    customizing && "outline-dashed outline-1 outline-offset-2 outline-border",
    className,
  );
  const style = { "--chip-color": chipColor } as CSSProperties;
  if (onClick && !customizing) {
    return (
      <button type="button" onClick={onClick} className={classes} style={style}>
        {content}
      </button>
    );
  }
  return (
    <div className={classes} style={style}>
      {controls}
      {content}
    </div>
  );
}
