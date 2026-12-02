import { CreditCard, Landmark } from "lucide-react";
import { resolveProcessorLabel } from "@/lib/payments-ledger";
import { cn } from "@/lib/utils";

/**
 * A payment processor's mark, as a small brand-coloured tile.
 *
 * - Whop and Commas (formerly Fanbasis, still stored under the key
 *   "fanbasis") use the app icons supplied by the business, in
 *   public/brand/processors.
 * - Stripe, PayPal, Wise, Zelle, Solana, Ethereum and Bitcoin use their real
 *   marks; the paths come from Simple Icons (CC0).
 * - Venmo (Simple Icons only has its wordmark, unreadable at this size) and
 *   Interac e-Transfer (not in Simple Icons) get a monogram in their brand
 *   colour until their icons are supplied.
 * - Bank wire and bank transfer get a generic bank glyph; they have no brand.
 */
type Mark =
  | { kind: "image"; src: string }
  | { kind: "path"; bg: string; fg: string; d: string; scale?: number }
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
  whop: { kind: "image", src: "/brand/processors/whop.png" },
  fanbasis: { kind: "image", src: "/brand/processors/commas.png" },
  zelle: {
    kind: "path",
    bg: "#6D1ED4",
    fg: "#FFFFFF",
    d: "M13.559 24h-2.841a.483.483 0 0 1-.483-.483v-2.765H5.638a.667.667 0 0 1-.666-.666v-2.234a.67.67 0 0 1 .142-.412l8.139-10.382h-7.25a.667.667 0 0 1-.667-.667V3.914c0-.367.299-.666.666-.666h4.23V.483c0-.266.217-.483.483-.483h2.841c.266 0 .483.217.483.483v2.765h4.323c.367 0 .666.299.666.666v2.137a.67.67 0 0 1-.141.41l-8.19 10.481h7.665c.367 0 .666.299.666.666v2.477a.667.667 0 0 1-.666.667h-4.32v2.765a.483.483 0 0 1-.483.483Z",
  },
  solana: {
    kind: "path",
    bg: "#000000",
    fg: "#9945FF",
    d: "m23.8764 18.0313-3.962 4.1393a.9201.9201 0 0 1-.306.2106.9407.9407 0 0 1-.367.0742H.4599a.4689.4689 0 0 1-.2522-.0733.4513.4513 0 0 1-.1696-.1962.4375.4375 0 0 1-.0314-.2545.4438.4438 0 0 1 .117-.2298l3.9649-4.1393a.92.92 0 0 1 .3052-.2102.9407.9407 0 0 1 .3658-.0746H23.54a.4692.4692 0 0 1 .2523.0734.4531.4531 0 0 1 .1697.196.438.438 0 0 1 .0313.2547.4442.4442 0 0 1-.1169.2297zm-3.962-8.3355a.9202.9202 0 0 0-.306-.2106.941.941 0 0 0-.367-.0742H.4599a.4687.4687 0 0 0-.2522.0734.4513.4513 0 0 0-.1696.1961.4376.4376 0 0 0-.0314.2546.444.444 0 0 0 .117.2297l3.9649 4.1394a.9204.9204 0 0 0 .3052.2102c.1154.049.24.0744.3658.0746H23.54a.469.469 0 0 0 .2523-.0734.453.453 0 0 0 .1697-.1961.4382.4382 0 0 0 .0313-.2546.4444.4444 0 0 0-.1169-.2297zM.46 6.7225h18.7815a.9411.9411 0 0 0 .367-.0742.9202.9202 0 0 0 .306-.2106l3.962-4.1394a.4442.4442 0 0 0 .117-.2297.4378.4378 0 0 0-.0314-.2546.453.453 0 0 0-.1697-.196.469.469 0 0 0-.2523-.0734H4.7596a.941.941 0 0 0-.3658.0745.9203.9203 0 0 0-.3052.2102L.1246 5.9687a.4438.4438 0 0 0-.1169.2295.4375.4375 0 0 0 .0312.2544.4512.4512 0 0 0 .1692.196.4689.4689 0 0 0 .2518.0739z",
  },
  ethereum: {
    kind: "path",
    bg: "#627EEA",
    fg: "#FFFFFF",
    d: "M11.944 17.97L4.58 13.62 11.943 24l7.37-10.38-7.372 4.35h.003zM12.056 0L4.69 12.223l7.365 4.354 7.365-4.35L12.056 0z",
  },
  bitcoin: {
    kind: "path",
    bg: "#F7931A",
    fg: "#FFFFFF",
    scale: 0.74,
    d: "M23.638 14.904c-1.602 6.43-8.113 10.34-14.542 8.736C2.67 22.05-1.244 15.525.362 9.105 1.962 2.67 8.475-1.243 14.9.358c6.43 1.605 10.342 8.115 8.738 14.548v-.002zm-6.35-4.613c.24-1.59-.974-2.45-2.64-3.03l.54-2.153-1.315-.33-.525 2.107c-.345-.087-.705-.167-1.064-.25l.526-2.127-1.32-.33-.54 2.165c-.285-.067-.565-.132-.84-.2l-1.815-.45-.35 1.407s.975.225.955.236c.535.136.63.486.615.766l-1.477 5.92c-.075.166-.24.406-.614.314.015.02-.96-.24-.96-.24l-.66 1.51 1.71.426.93.242-.54 2.19 1.32.327.54-2.17c.36.1.705.19 1.05.273l-.51 2.154 1.32.33.545-2.19c2.24.427 3.93.257 4.64-1.774.57-1.637-.03-2.58-1.217-3.196.854-.193 1.5-.76 1.68-1.93h.01zm-3.01 4.22c-.404 1.64-3.157.75-4.05.53l.72-2.9c.896.23 3.757.67 3.33 2.37zm.41-4.24c-.37 1.49-2.662.735-3.405.55l.654-2.64c.744.18 3.137.524 2.75 2.084v.006z",
  },
  venmo: { kind: "letter", bg: "#008CFF", fg: "#FFFFFF", letter: "V" },
  etransfer: { kind: "letter", bg: "#FDB913", fg: "#000000", letter: "e" },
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
    const Icon = processor === "bank_transfer" || processor === "wire" ? Landmark : CreditCard;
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
  if (mark.kind === "image") {
    return (
      <img
        src={mark.src}
        alt=""
        aria-hidden
        width={size}
        height={size}
        className={cn(box, "object-cover")}
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span aria-hidden className={box} style={{ width: size, height: size, background: mark.bg }}>
      {mark.kind === "path" ? (
        <svg
          viewBox="0 0 24 24"
          style={{ width: size * (mark.scale ?? 0.62), height: size * (mark.scale ?? 0.62) }}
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
