import { CreditCard, Landmark } from "lucide-react";
import { resolveProcessorLabel } from "@/lib/payments-ledger";
import { cn } from "@/lib/utils";

/**
 * A payment processor's mark, as a small brand-coloured tile.
 *
 * Stripe, PayPal and Wise use their real marks — the paths come from Simple
 * Icons (CC0), which is the canonical source for them. Whop and Commas
 * (formerly Fanbasis, still stored under the key "fanbasis") are not in that
 * set, so they get a monogram in their own brand colour rather than a
 * guessed-at redraw of their logo.
 */
type Mark =
  | { kind: "path"; bg: string; fg: string; d: string }
  | { kind: "letter"; bg: string; fg: string; letter: string };

const MARKS: Record<string, Mark> = {
  stripe: {
    kind: "path",
    bg: "#635BFF",
    fg: "#FFFFFF",
    d: "M13.976 9.15c-2.172-.806-3.356-1.426-3.356-2.409 0-.831.683-1.305 1.901-1.305 2.227 0 4.515.858 6.09 1.631l.89-5.494C18.252.975 15.697 0 12.165 0 9.667 0 7.589.654 6.104 1.872 4.56 3.147 3.757 4.992 3.757 7.218c0 4.039 2.467 5.76 6.476 7.219 2.585.92 3.445 1.574 3.445 2.583 0 .98-.84 1.545-2.354 1.545-1.875 0-4.965-.921-6.99-2.109l-.9 5.555C5.175 22.99 8.385 24 11.714 24c2.641 0 4.843-.624 6.328-1.813 1.664-1.305 2.525-3.236 2.525-5.732 0-4.128-2.524-5.851-6.594-7.305h.003z",
  },
  paypal: {
    kind: "path",
    bg: "#002991",
    fg: "#FFFFFF",
    d: "M15.607 4.653H8.941L6.645 19.251H1.82L4.862 0h7.995c3.754 0 6.375 2.294 6.473 5.513-.648-.478-2.105-.86-3.722-.86m6.57 5.546c0 3.41-3.01 6.853-6.958 6.853h-2.493L11.595 24H6.74l1.845-11.538h3.592c4.208 0 7.346-3.634 7.153-6.949a5.24 5.24 0 0 1 2.848 4.686M9.653 5.546h6.408c.907 0 1.942.222 2.363.541-.195 2.741-2.655 5.483-6.441 5.483H8.714Z",
  },
  wise: {
    kind: "path",
    bg: "#9FE870",
    fg: "#163300",
    d: "M6.488 7.469 0 15.05h11.585l1.301-3.576H7.922l3.033-3.507.01-.092L8.993 4.48h8.873l-6.878 18.925h4.706L24 .595H2.543l3.945 6.874Z",
  },
  whop: { kind: "letter", bg: "#FF6243", fg: "#FFFFFF", letter: "W" },
  fanbasis: { kind: "letter", bg: "#12B981", fg: "#FFFFFF", letter: "C" },
};

export function hasProcessorMark(processor: string | null | undefined): boolean {
  return !!processor && processor in MARKS;
}

export function ProcessorMark({
  processor,
  size = 18,
  className,
}: {
  processor: string | null | undefined;
  size?: number;
  className?: string;
}) {
  const mark = processor ? MARKS[processor] : undefined;
  const box = cn(
    "inline-grid shrink-0 place-items-center overflow-hidden rounded-[5px]",
    className,
  );
  if (!mark) {
    const Icon = processor === "bank_transfer" ? Landmark : CreditCard;
    return (
      <span
        aria-hidden
        className={cn(box, "border border-border bg-muted/30 text-muted-foreground")}
        style={{ width: size, height: size }}
      >
        <Icon style={{ width: size * 0.6, height: size * 0.6 }} />
      </span>
    );
  }
  return (
    <span aria-hidden className={box} style={{ width: size, height: size, background: mark.bg }}>
      {mark.kind === "path" ? (
        <svg
          viewBox="0 0 24 24"
          style={{ width: size * 0.62, height: size * 0.62 }}
          fill={mark.fg}
          role="presentation"
        >
          <path d={mark.d} />
        </svg>
      ) : (
        <span
          className="font-sans font-bold leading-none"
          style={{ color: mark.fg, fontSize: size * 0.6 }}
        >
          {mark.letter}
        </span>
      )}
    </span>
  );
}

/** Mark + name, for table cells and breakdown rows. */
export function ProcessorName({
  processor,
  size = 18,
  className,
}: {
  processor: string | null | undefined;
  size?: number;
  className?: string;
}) {
  const label = resolveProcessorLabel(processor);
  if (!processor) return <span className={cn("text-muted-foreground", className)}>{label}</span>;
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <ProcessorMark processor={processor} size={size} />
      <span>{label}</span>
    </span>
  );
}
