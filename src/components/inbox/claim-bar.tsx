/** Who has this lead, and the claim button / countdown for new leads. */
import { useEffect, useState } from "react";
import { Hand, Timer, UserCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { secondsLeft, type ClaimState, type LeadAccess } from "@/lib/lead-claims";
import { cn } from "@/lib/utils";

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export function ClaimBar({
  claim,
  access,
  onClaim,
  onRelease,
  onExpire,
  busy,
}: {
  claim: ClaimState & { ownerName: string | null };
  access: LeadAccess;
  onClaim: () => void;
  onRelease: () => void;
  onExpire: () => void;
  busy: boolean;
}) {
  const { user } = useAuth();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (claim.state !== "holding") return;
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, [claim.state]);
  const left = secondsLeft(claim, now);
  useEffect(() => {
    if (left === 0) onExpire();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fire once when it reaches zero
  }, [left === 0]);

  const mine = claim.state !== "open" && claim.userId === user?.id;
  const who = claim.ownerName ?? "Another rep";

  let icon = UserCheck;
  let text: string;
  let tone = "text-muted-foreground";
  let action: React.ReactNode = null;

  switch (claim.state) {
    case "open":
      icon = Hand;
      tone = "text-foreground";
      text = "New lead. Nobody has it yet.";
      if (access.claimsOnContact)
        action = (
          <Button size="sm" onClick={onClaim} disabled={busy}>
            Claim
          </Button>
        );
      break;
    case "holding":
      icon = Timer;
      if (mine) {
        tone = left != null && left <= 60 ? "text-destructive" : "text-foreground";
        text = `You claimed this lead. Text or call within ${mmss(left ?? 0)} or anyone can claim it.`;
        action = (
          <Button size="sm" variant="ghost" onClick={onRelease} disabled={busy}>
            Give back
          </Button>
        );
      } else {
        text = `${who} claimed this lead. ${mmss(left ?? 0)} left for them to reach out.`;
      }
      break;
    case "expired":
      icon = Timer;
      if (mine) {
        tone = "text-destructive";
        text = "Your 5 minutes ran out. It's still yours until someone else claims it.";
      } else {
        tone = "text-foreground";
        text = `${who} claimed this lead but didn't reach out in time.`;
        if (access.claimsOnContact)
          action = (
            <Button size="sm" onClick={onClaim} disabled={busy}>
              Claim
            </Button>
          );
      }
      break;
    case "owned":
      text = mine ? "Your lead." : `${who}'s lead.`;
      break;
    case "dm":
      text = `DM lead, ${claim.name ? `${claim.name}'s` : "a setter's"}. Dialers don't call.`;
      break;
  }
  const Icon = icon;
  return (
    <div className="flex min-h-[48px] flex-wrap items-center gap-2 border-b border-border px-4 py-2">
      <Icon className={cn("h-4 w-4 shrink-0", tone)} />
      <span className={cn("flex-1 text-xs tabular-nums", tone)}>{text}</span>
      {action}
    </div>
  );
}
