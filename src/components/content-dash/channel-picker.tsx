/**
 * Pick which social / ad channels a workspace uses. A channel left out is not
 * drawn anywhere on the Content Command Center, so a workspace that never
 * posts on TikTok doesn't get an empty TikTok section.
 */
import { Check } from "lucide-react";
import { CHANNELS } from "@/lib/content-dash/channels";
import type { PlatformId } from "@/lib/content-dash/types";
import { cn } from "@/lib/utils";
import ChannelLogo from "./ui/ChannelLogo";

export function ChannelPicker({
  value,
  onChange,
  disabled,
  className,
}: {
  value: PlatformId[];
  onChange: (next: PlatformId[]) => void;
  disabled?: boolean;
  className?: string;
}) {
  const toggle = (id: PlatformId) =>
    onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);
  return (
    <div className={cn("grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5", className)}>
      {CHANNELS.map((c) => {
        const on = value.includes(c.id);
        return (
          <button
            key={c.id}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            onClick={() => toggle(c.id)}
            className={cn(
              "flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60",
              on
                ? "border-foreground/30 bg-muted text-foreground"
                : "border-border text-muted-foreground hover:bg-muted/50 hover:text-foreground",
            )}
          >
            <ChannelLogo id={c.id} size={16} />
            <span className="min-w-0 flex-1">
              {c.name}
              <span className="block text-3xs font-normal text-muted-foreground">
                {c.kind === "paid" ? "Paid ads" : "Organic"}
              </span>
            </span>
            <span
              className={cn(
                "flex h-4 w-4 flex-none items-center justify-center rounded border",
                on ? "border-foreground bg-foreground text-background" : "border-border",
              )}
              aria-hidden
            >
              {on && <Check className="h-3 w-3" />}
            </span>
          </button>
        );
      })}
    </div>
  );
}
