import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import type { ReactElement, ReactNode } from "react";

/**
 * The hover card for hand-drawn marks (bar segments, hour columns): opens
 * at once, styled like the recharts tooltips in TimeChart. The child is the
 * hit target, so give it more room than the visible mark.
 */
export function HoverTip({
  content,
  children,
  side = "top",
}: {
  content: ReactNode;
  children: ReactElement;
  side?: "top" | "bottom";
}) {
  return (
    <TooltipPrimitive.Provider delayDuration={0} skipDelayDuration={0}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            side={side}
            sideOffset={6}
            collisionPadding={8}
            className="z-50 min-w-[140px] rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-[0_16px_40px_-12px_rgb(1_3_12_/_0.65)]"
          >
            {content}
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}

/** One row of a hover card: swatch, name, value, optional share. */
export function TipRow({
  color,
  label,
  value,
  share,
}: {
  color: string;
  label: string;
  value: string;
  share?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="flex items-center gap-1.5 text-muted-foreground">
        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
        {label}
      </span>
      <span className="font-medium tabular-nums text-foreground">
        {value}
        {share && <span className="ml-1.5 font-normal text-muted-foreground">{share}</span>}
      </span>
    </div>
  );
}

/**
 * A split bar (shares of a whole) where each segment answers hover: the
 * hovered one stays bright, the rest dim, and a card below gives its
 * numbers (below, so it never covers the figure the bar sits under).
 */
export function SplitBar({
  parts,
  heightClass,
  label,
}: {
  parts: { key: string; label: string; color: string; value: string; share: number }[];
  /** Tailwind height of the visible bar, e.g. "h-1.5". */
  heightClass: string;
  label: string;
}) {
  const total = parts.reduce((s, p) => s + p.share, 0);
  if (total <= 0) return null;
  return (
    // title="" stops a card's own title from popping up over the bar.
    <div className="group/bar flex w-full gap-[2px]" aria-label={label} role="group" title="">
      {parts.map((p, i) => (
        <HoverTip
          key={p.key}
          side="bottom"
          content={
            <TipRow
              color={p.color}
              label={p.label}
              value={p.value}
              share={`${Math.round((p.share / total) * 100)}%`}
            />
          }
        >
          <div
            className="group/seg -my-1.5 cursor-default py-1.5"
            style={{ width: `${(p.share / total) * 100}%`, minWidth: 3 }}
          >
            <div
              className={`${heightClass} transition-opacity group-hover/bar:opacity-35 group-hover/seg:!opacity-100 ${
                i === 0 ? "rounded-l-full" : ""
              } ${i === parts.length - 1 ? "rounded-r-full" : ""}`}
              style={{ backgroundColor: p.color }}
            />
          </div>
        </HoverTip>
      ))}
    </div>
  );
}
