/**
 * The AscendOS butterfly as a loading state: the pieces assemble (A first,
 * then the lower and upper wings), then the wings beat slowly about the
 * body while the app loads. Holds still under prefers-reduced-motion.
 *
 * Paths are the brand mark (public/brand/ascend-mark-blue.svg), split into
 * pieces so each can move on its own.
 */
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

/** Full-screen "loading your workspace" state. */
export function BrandLoader({ label = "Loading workspace" }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="grid min-h-screen place-items-center bg-background"
    >
      <div className="flex flex-col items-center gap-5">
        <ButterflyMark size={72} />
        <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <span>{label}</span>
          <span className="loader-dots" aria-hidden>
            <span />
            <span />
            <span />
          </span>
        </div>
      </div>
    </div>
  );
}
