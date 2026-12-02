import type { ReactNode } from "react";
import { Sparkline } from "@/components/sparkline";
import { SPECTRUM_VAR, type SpectrumPosition } from "@/lib/spectrum";

export type StatusPill = {
  label: string;
  tone?: "default" | "success" | "warning" | "destructive" | "accent";
  spectrum?: SpectrumPosition;
};
/** `spectrum`, when set, takes precedence over `tone` for the value + sparkline color — a funnel-position stat (B4), not a semantic-state one. */
export type HeroStat = {
  label: string;
  value: string;
  spark?: number[];
  tone?: "default" | "success" | "warning" | "destructive";
  spectrum?: SpectrumPosition;
};

const PILL_TONE: Record<NonNullable<StatusPill["tone"]>, string> = {
  default: "var(--muted-foreground)",
  success: "var(--color-success)",
  warning: "var(--color-warning)",
  destructive: "var(--destructive)",
  accent: "var(--accent)",
};

/**
 * The page header: where you are, what the page is for, what is true right
 * now, and the page's controls — on the canvas, not in a banner. A row of
 * summary stats, when a page passes them, sits underneath as plain figures.
 *
 * `icon` is accepted for compatibility and shown small beside the eyebrow;
 * the old glass artwork and accent-coloured title word are gone.
 */
export function PageHero({
  icon,
  eyebrow,
  title,
  subtitle,
  status,
  stats,
  actions,
}: {
  icon?: ReactNode;
  eyebrow?: string;
  title: string;
  subtitle?: string;
  status?: StatusPill[];
  stats?: HeroStat[];
  actions?: ReactNode;
}) {
  return (
    <header className="border-b border-border pb-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          {(eyebrow || icon) && (
            <div className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground [&_svg]:h-3.5 [&_svg]:w-3.5">
              {icon}
              {eyebrow && <span>{eyebrow}</span>}
            </div>
          )}
          <h1 className="text-[1.375rem] font-semibold leading-tight tracking-[-0.015em] sm:text-2xl">
            {title}
          </h1>
          {subtitle && <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{subtitle}</p>}
          {status && status.length > 0 && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {status.map((s, i) => (
                <span
                  key={i}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-0.5 text-xs text-foreground/85"
                >
                  <span
                    className="status-dot"
                    style={{
                      color: s.spectrum ? SPECTRUM_VAR[s.spectrum] : PILL_TONE[s.tone ?? "default"],
                    }}
                  />
                  {s.label}
                </span>
              ))}
            </div>
          )}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>

      {stats && stats.length > 0 && (
        <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-4">
          {stats.map((s, i) => {
            const toneColor = s.spectrum
              ? SPECTRUM_VAR[s.spectrum]
              : s.tone === "success"
                ? "var(--color-success)"
                : s.tone === "destructive"
                  ? "var(--destructive)"
                  : s.tone === "warning"
                    ? "var(--color-warning)"
                    : "var(--muted-foreground)";
            return (
              <div key={i} className="min-w-0">
                <div className="truncate text-xs text-muted-foreground">{s.label}</div>
                <div className="mt-0.5 flex items-center gap-3">
                  <span className="text-lg font-semibold tabular-nums tracking-tight">
                    {s.value}
                  </span>
                  {s.spark && s.spark.length > 1 && (
                    <Sparkline
                      data={s.spark}
                      width={56}
                      height={18}
                      stroke={toneColor}
                      strokeWidth={1.5}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </header>
  );
}
