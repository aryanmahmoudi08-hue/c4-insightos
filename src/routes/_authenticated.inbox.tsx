import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Inbox as InboxIcon } from "lucide-react";
import { TopBar } from "@/components/app-sidebar";
import { useAuth, useCurrentOrg } from "@/hooks/use-auth";
import { useDemoMode } from "@/hooks/use-demo-mode";
import { DemoModeBanner } from "@/components/demo-mode-banner";
import { buildDemoInbox, isDemoLeadId } from "@/lib/demo-inbox";
import { cn } from "@/lib/utils";
import { getInboxFn } from "@/lib/conversation.functions";
import type { InboxView } from "@/lib/conversation.server";
import { InboxList } from "@/components/inbox/inbox-list";
import { ConversationView } from "@/components/inbox/conversation-view";
import { LeadPanel } from "@/components/inbox/lead-panel";
import { LeadPopup } from "@/components/lead-popup";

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
  const { devBypass, user } = useAuth();
  const orgId = (org as { org_id?: string } | undefined)?.org_id;
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/inbox" });
  const view: InboxView = search.view ?? "new";
  const { demoMode } = useDemoMode();
  // A mock lead left in the address after Mock Data is turned off isn't a lead.
  const selected =
    search.lead && (demoMode || !isDemoLeadId(search.lead)) ? search.lead : undefined;
  const getInbox = useServerFn(getInboxFn);

  const list = useQuery({
    queryKey: ["inbox", orgId, view],
    enabled: !!orgId && !devBypass && !demoMode,
    queryFn: () => getInbox({ data: { orgId: orgId!, view } }),
    refetchInterval: 15_000,
  });
  // Mock Data swaps every source on this page together: the list, the thread
  // and the side panel all read the same fixtures, never a real row beside one.
  const demo = useMemo(
    () => (demoMode && user ? buildDemoInbox({ id: user.id, name: "You" }) : null),
    // Rebuilt when the view changes so "3 minutes ago" stays true.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [demoMode, user?.id, view],
  );
  const rows = demo ? demo.rows(view) : (list.data?.rows ?? []);
  const isManager = demo ? true : (list.data?.isManager ?? false);
  const demoThread = demo && selected ? demo.conversation(selected) : null;

  const [popupLead, setPopupLead] = useState<string | null>(null);
  const openLead = () => {
    if (!selected) return;
    // Mock leads aren't in the database, so there's no full record to open.
    if (demo) {
      toast("The lead pop-up opens for real leads. Turn off Mock data to use it.");
      return;
    }
    setPopupLead(selected);
  };

  const go = (next: { view?: InboxView; lead?: string | undefined }) =>
    navigate({ search: (s) => ({ ...s, ...next }), replace: true });

  return (
    <>
      <TopBar
        title="Inbox"
        subtitle="Every lead's texts, calls, notes and journey in one thread. New leads wait here to be claimed."
      />
      <div className="space-y-2 p-2 md:p-4">
        {demo && <DemoModeBanner demoMode />}
        {!demo && (devBypass || !orgId) ? (
          <p className="p-6 text-sm text-muted-foreground">
            The Inbox needs a signed-in workspace.
          </p>
        ) : (
          <div
            className={cn(
              "grid min-h-[520px] overflow-hidden rounded-xl border border-border bg-card",
              // The Mock Data banner takes about 3rem above the box.
              demo ? "h-[calc(100dvh-18rem)]" : "h-[calc(100dvh-15rem)]",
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
                rows={rows}
                loading={!demo && list.isLoading}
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
                    orgId={orgId ?? ""}
                    leadId={selected}
                    demo={demo ? demoThread : undefined}
                    onOpenLead={openLead}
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
              {selected && (
                <LeadPanel
                  orgId={orgId ?? ""}
                  leadId={selected}
                  isManager={isManager}
                  demo={demo ? demoThread : undefined}
                  onOpenLead={openLead}
                />
              )}
            </div>
          </div>
        )}
      </div>
      {orgId && <LeadPopup orgId={orgId} leadId={popupLead} onClose={() => setPopupLead(null)} />}
    </>
  );
}
