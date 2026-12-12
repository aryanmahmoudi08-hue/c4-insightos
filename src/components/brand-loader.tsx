/**
 * The AscendOS butterfly as a loading state: the pieces assemble (A first,
 * then the lower and upper wings), then the wings beat slowly about the
 * body while the app loads. Holds still under prefers-reduced-motion.
 *
 * Paths are the brand mark (public/brand/ascend-mark-blue.svg), split into
 * pieces so each can move on its own.
 */
import { useEffect, useState } from "react";
import { Check, RotateCw } from "lucide-react";
import { cn } from "@/lib/utils";

const UPPER_LEFT =
  "M6.0 3.4 L186.0 74.6 Q192.0 77.0 195.9 82.2 L230.1 126.8 Q234.0 132.0 231.7 138.1 L210.3 195.9 Q208.0 202.0 201.5 202.0 L113.5 202.0 Q107.0 202.0 101.6 198.4 L51.4 165.6 Q46.0 162.0 44.2 155.8 L1.8 7.2 Q0.0 1.0 6.0 3.4Z";
const UPPER_RIGHT =
  "M434.6 165.6 L384.4 198.4 Q379.0 202.0 372.5 202.0 L284.5 202.0 Q278.0 202.0 275.7 195.9 L254.3 138.1 Q252.0 132.0 255.9 126.8 L290.1 82.2 Q294.0 77.0 300.0 74.6 L480.0 3.4 Q486.0 1.0 484.2 7.2 L441.8 155.8 Q440.0 162.0 434.6 165.6Z";
const LOWER_LEFT =
  "M195.8 231.1 L171.2 300.9 Q169.0 307.0 163.7 310.8 L119.3 343.2 Q114.0 347.0 110.6 341.5 L79.4 291.5 Q76.0 286.0 79.2 280.3 L100.8 241.7 Q104.0 236.0 110.5 235.2 L191.5 225.8 Q198.0 225.0 195.8 231.1Z";
const LOWER_RIGHT =
  "M385.2 241.7 L406.8 280.3 Q410.0 286.0 406.6 291.5 L375.4 341.5 Q372.0 347.0 366.7 343.2 L322.3 310.8 Q317.0 307.0 314.8 300.9 L290.2 231.1 Q288.0 225.0 294.5 225.8 L375.5 235.2 Q382.0 236.0 385.2 241.7Z";
const A =
  "M245.3 166.1 L284.7 272.9 Q287.0 279.0 280.5 279.0 L205.5 279.0 Q199.0 279.0 201.3 272.9 L240.7 166.1 Q243.0 160.0 245.3 166.1Z";

export function ButterflyMark({
  size = 56,
  animated = true,
  className,
}: {
  size?: number;
  animated?: boolean;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 486 347"
      width={size}
      height={(size * 347) / 486}
      className={cn("butterfly", animated && "butterfly-animated", className)}
      aria-hidden
    >
      <g className="bf-piece bf-a">
        <path d={A} />
      </g>
      <g className="bf-piece bf-lower bf-left">
        <path d={LOWER_LEFT} />
      </g>
      <g className="bf-piece bf-lower bf-right">
        <path d={LOWER_RIGHT} />
      </g>
      <g className="bf-piece bf-upper bf-left">
        <path d={UPPER_LEFT} />
      </g>
      <g className="bf-piece bf-upper bf-right">
        <path d={UPPER_RIGHT} />
      </g>
    </svg>
  );
}

export type LoaderStage = "auth" | "workspace";

const STEPS: { key: LoaderStage; label: string }[] = [
  { key: "auth", label: "Signing you in" },
  { key: "workspace", label: "Opening your workspace" },
];

/**
 * Full-screen loading state for the app shell. It shows the step the shell
 * is really waiting on (sign-in, then the workspace) rather than a made-up
 * percentage, and if it's slow it says so and offers a reload instead of
 * spinning forever.
 */
export function BrandLoader({
  stage = "workspace",
  startElapsedMs = 0,
}: {
  stage?: LoaderStage;
  /** Start as if it had already been loading this long (preview page only). */
  startElapsedMs?: number;
}) {
  const [elapsed, setElapsed] = useState(startElapsedMs);
  useEffect(() => {
    const started = Date.now() - startElapsedMs;
    setElapsed(startElapsedMs);
    const t = setInterval(() => setElapsed(Date.now() - started), 1000);
    return () => clearInterval(t);
  }, [startElapsedMs]);
  const current = STEPS.findIndex((s) => s.key === stage);
  const slow = elapsed >= 8_000;
  const stuck = elapsed >= 15_000;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={STEPS[current].label}
      className="app-canvas relative grid min-h-screen place-items-center overflow-hidden px-6"
    >
      <div className="loader-stage flex w-full max-w-xs flex-col items-center">
        {/* Mark, glow and orbit */}
        <div className="relative grid h-40 w-40 place-items-center">
          <span className="loader-glow absolute inset-4 rounded-full" aria-hidden />
          <svg viewBox="0 0 160 160" className="loader-orbit absolute inset-0" aria-hidden>
            <circle cx="80" cy="80" r="74" className="loader-track" />
            <circle cx="80" cy="80" r="74" className="loader-arc" pathLength={100} />
          </svg>
          <ButterflyMark size={84} className="relative" />
        </div>

        <div className="loader-rise mt-6 text-center" style={{ animationDelay: "250ms" }}>
          <div className="text-lg font-semibold tracking-tight text-foreground">Ascend OS</div>
          <div className="mt-0.5 text-2xs uppercase tracking-[0.18em] text-muted-foreground">
            Ascend Capital
          </div>
        </div>

        {/* The real steps */}
        <ol
          className="loader-rise mt-8 w-full space-y-2.5"
          style={{ animationDelay: "400ms" }}
          aria-label="Loading steps"
        >
          {STEPS.map((s, i) => {
            const done = i < current;
            const active = i === current;
            return (
              <li
                key={s.key}
                className={cn(
                  "flex items-center gap-3 text-[13px] transition-colors duration-300",
                  done && "text-muted-foreground",
                  active && "text-foreground",
                  !done && !active && "text-muted-foreground/45",
                )}
              >
                <span
                  className={cn(
                    "grid h-5 w-5 shrink-0 place-items-center rounded-full border transition-colors duration-300",
                    done && "border-accent/50 bg-accent/15 text-accent",
                    active && "border-accent/70",
                    !done && !active && "border-border",
                  )}
                  aria-hidden
                >
                  {done ? (
                    <Check className="h-3 w-3" strokeWidth={3} />
                  ) : active ? (
                    <span className="loader-pip h-1.5 w-1.5 rounded-full bg-accent" />
                  ) : null}
                </span>
                <span>{s.label}</span>
                {done && <span className="sr-only">done</span>}
              </li>
            );
          })}
        </ol>

        {/* Indeterminate bar: moving while work is happening, no fake % */}
        <div
          className="loader-rise mt-6 h-[3px] w-full overflow-hidden rounded-full bg-border/60"
          style={{ animationDelay: "500ms" }}
          aria-hidden
        >
          <span className="loader-bar block h-full w-1/3 rounded-full" />
        </div>

        <div className="mt-5 min-h-12 text-center text-2xs leading-relaxed text-muted-foreground">
          {stuck ? (
            <div className="loader-rise space-y-2">
              <p>This is taking much longer than it should. Your connection may have dropped.</p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <RotateCw className="h-3.5 w-3.5" /> Reload
              </button>
            </div>
          ) : slow ? (
            <p className="loader-rise">Taking longer than usual. Still working on it.</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
