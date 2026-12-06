import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Inbox as InboxIcon } from "lucide-react";
import { TopBar } from "@/components/app-sidebar";
import { useAuth, useCurrentOrg } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";
import { getInboxFn } from "@/lib/conversation.functions";
import type { InboxView } from "@/lib/conversation.server";
import { InboxList } from "@/components/inbox/inbox-list";
import { ConversationView } from "@/components/inbox/conversation-view";
import { LeadPanel } from "@/components/inbox/lead-panel";

const VIEWS: InboxView[] = ["new", "mine", "all"];

export const Route = createFileRoute("/_authenticated/inbox")({
  head: () => ({ meta: [{ title: "Inbox | AscendOS" }] }),
  validateSearch: (s: Record<string, unknown>) => ({
    view: VIEWS.includes(s.view as InboxView) ? (s.view as InboxView) : undefined,
    lead: typeof s.lead === "string" ? s.lead : undefined,
  }),
  component: Inbox,
});

function Inbox() {
  const { data: org } = useCurrentOrg();
  const { devBypass } = useAuth();
  const orgId = (org as { org_id?: string } | undefined)?.org_id;
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/inbox" });
  const view: InboxView = search.view ?? "new";
  const selected = search.lead;
  const getInbox = useServerFn(getInboxFn);

  const list = useQuery({
    queryKey: ["inbox", orgId, view],
    enabled: !!orgId && !devBypass,
    queryFn: () => getInbox({ data: { orgId: orgId!, view } }),
    refetchInterval: 15_000,
  });
  const isManager = list.data?.isManager ?? false;

  const go = (next: { view?: InboxView; lead?: string | undefined }) =>
    navigate({ search: (s) => ({ ...s, ...next }), replace: true });

  return (
    <>
      <TopBar
        title="Inbox"
        subtitle="Every lead's texts, calls, notes and journey in one thread. New leads wait here to be claimed."
      />
      <div className="p-2 md:p-4">
        {devBypass || !orgId ? (
          <p className="p-6 text-sm text-muted-foreground">
            The Inbox needs a signed-in workspace.
          </p>
        ) : (
          <div
            className={cn(
              "grid h-[calc(100dvh-15rem)] min-h-[520px] overflow-hidden rounded-xl border border-border bg-card",
              "grid-cols-1 md:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[300px_minmax(0,1fr)_280px]",
            )}
          >
            <div
              className={cn(
                "min-h-0 border-border md:flex md:flex-col md:border-r",
                selected ? "hidden" : "flex flex-col",
              )}
            >
              <InboxList
                view={view}
                onView={(v) => go({ view: v })}
                rows={list.data?.rows ?? []}
                loading={list.isLoading}
                selected={selected}
                onSelect={(lead) => go({ lead })}
                isManager={isManager}
              />
            </div>

            <div className={cn("min-h-0 flex-col", selected ? "flex" : "hidden md:flex")}>
              {selected ? (
                <>
                  <button
                    type="button"
                    onClick={() => go({ lead: undefined })}
                    className="flex items-center gap-1.5 border-b border-border px-4 py-2 text-xs text-muted-foreground md:hidden"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" /> All conversations
                  </button>
                  <ConversationView
                    key={selected}
                    orgId={orgId}
                    leadId={selected}
                    className="min-h-0 flex-1"
                  />
                </>
              ) : (
                <div className="grid flex-1 place-items-center p-8 text-center text-sm text-muted-foreground">
                  <div>
                    <InboxIcon className="mx-auto mb-2 h-6 w-6" />
                    Pick a lead to see their conversation.
                  </div>
                </div>
              )}
            </div>

            <div className="hidden min-h-0 border-l border-border xl:block">
              {selected && <LeadPanel orgId={orgId} leadId={selected} isManager={isManager} />}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
