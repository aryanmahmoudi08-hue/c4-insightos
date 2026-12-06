/**
 * "Templates" in the Inbox reply box: the workspace's saved texts or emails,
 * already filled in for this lead. Picking one replaces the draft; anything
 * it couldn't fill (no call booked, say) is left as {field} to edit by hand.
 */
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { FileText, Loader2 } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { templatesForLeadFn } from "@/lib/automations.functions";

export function TemplatePicker({
  orgId,
  leadId,
  channel,
  onPick,
}: {
  orgId: string;
  leadId: string;
  channel: "sms" | "email";
  onPick: (t: { subject: string; body: string }) => void;
}) {
  const [open, setOpen] = useState(false);
  const fetchTemplates = useServerFn(templatesForLeadFn);
  const q = useQuery({
    queryKey: ["lead-templates", orgId, leadId],
    enabled: open,
    staleTime: 60_000,
    queryFn: () => fetchTemplates({ data: { orgId, leadId } }),
  });
  const list = (q.data ?? []).filter((t) => t.channel === channel);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="ml-auto inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <FileText className="h-3.5 w-3.5" />
          Templates
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel className="text-2xs font-normal text-muted-foreground">
          {channel === "sms" ? "Text" : "Email"} templates, filled in for this lead
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {q.isLoading ? (
          <div className="p-3 text-center">
            <Loader2 className="mx-auto h-4 w-4 animate-spin text-muted-foreground" />
          </div>
        ) : q.isError ? (
          <p className="p-2 text-xs text-destructive">{(q.error as Error).message}</p>
        ) : list.length === 0 ? (
          <p className="p-2 text-xs text-muted-foreground">
            None yet.{" "}
            <Link to="/automations" className="underline underline-offset-2">
              Add one
            </Link>
          </p>
        ) : (
          list.map((t) => (
            <DropdownMenuItem
              key={t.id}
              className="flex-col items-start gap-0.5"
              onSelect={() => {
                onPick({ subject: t.subject, body: t.body });
                if (t.missing.length)
                  toast.message(
                    `Fill in ${t.missing.map((f) => `{${f}}`).join(", ")} before sending: this lead has nothing for ${t.missing.length > 1 ? "them" : "it"}.`,
                  );
              }}
            >
              <span className="text-sm">{t.name}</span>
              <span className="line-clamp-2 text-2xs text-muted-foreground">
                {t.subject ? `${t.subject} · ` : ""}
                {t.body}
              </span>
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
