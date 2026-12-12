import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { RotateCw } from "lucide-react";
import { BrandLoader, type LoaderStage } from "@/components/brand-loader";
import { cn } from "@/lib/utils";

/**
 * The shell's loading screen, held open so it can be seen and shown to
 * people — it normally flashes by too fast. No sign-in and no data: it is
 * the same BrandLoader the app renders, with controls to pick the step and
 * jump to the slow / stuck states.
 */
export const Route = createFileRoute("/loading-preview")({
  component: LoadingPreview,
  head: () => ({
    meta: [{ title: "Loading screen preview | AscendOS" }, { name: "robots", content: "noindex" }],
  }),
});

const STAGES: { value: LoaderStage; label: string }[] = [
  { value: "auth", label: "Signing in" },
  { value: "workspace", label: "Opening workspace" },
];
const TIMES: { value: number; label: string }[] = [
  { value: 0, label: "Normal" },
  { value: 8_000, label: "Slow · 8s" },
  { value: 15_000, label: "Stuck · 15s" },
];

function LoadingPreview() {
  const [stage, setStage] = useState<LoaderStage>("auth");
  const [start, setStart] = useState(0);
  const [run, setRun] = useState(0);

  return (
    <div className="relative">
      <BrandLoader key={`${run}-${start}`} stage={stage} startElapsedMs={start} />

      <div className="fixed inset-x-0 bottom-4 z-10 flex justify-center px-4">
        <div className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-border bg-card/90 p-2 text-xs shadow-xl backdrop-blur">
          <span className="px-1.5 text-3xs font-medium uppercase tracking-wider text-muted-foreground">
            Preview
          </span>
          <Segment
            label="Step"
            options={STAGES}
            value={stage}
            onChange={(v) => setStage(v as LoaderStage)}
          />
          <Segment
            label="Time"
            options={TIMES}
            value={start}
            onChange={(v) => setStart(v as number)}
          />
          <button
            type="button"
            onClick={() => setRun((r) => r + 1)}
            className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <RotateCw className="h-3.5 w-3.5" /> Replay
          </button>
          <Link
            to="/home"
            className="rounded-md px-2.5 py-1.5 font-medium text-accent hover:underline"
          >
            Open the app
          </Link>
        </div>
      </div>
    </div>
  );
}

function Segment<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-lg bg-muted/60 p-0.5">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded-md px-2.5 py-1 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            value === o.value
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
