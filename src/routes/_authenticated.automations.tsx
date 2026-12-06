import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2 } from "lucide-react";
import { TopBar } from "@/components/app-sidebar";
import { useAuth, useCurrentOrg } from "@/hooks/use-auth";
import { listAutomationsFn } from "@/lib/automations.functions";
import { AutomationCard } from "@/components/automations/automation-card";
import { TemplatesSection } from "@/components/automations/templates-section";

export const Route = createFileRoute("/_authenticated/automations")({
  head: () => ({ meta: [{ title: "Automations | AscendOS" }] }),
  component: Automations,
});

function Automations() {
  const { data: org } = useCurrentOrg();
  const { devBypass } = useAuth();
  const orgId = (org as { org_id?: string } | undefined)?.org_id;
  const list = useServerFn(listAutomationsFn);
  const q = useQuery({
    queryKey: ["automations", orgId],
    enabled: !!orgId && !devBypass,
    queryFn: () => list({ data: { orgId: orgId! } }),
    refetchInterval: 60_000,
  });

  return (
    <>
      <TopBar
        title="Automations"
        subtitle="Texts and emails that go out on their own when something happens. Each is off until you turn it on, and every send shows in the lead's Inbox thread."
      />
      <div className="mx-auto max-w-4xl space-y-4 p-3 md:p-6">
        {devBypass || !orgId ? (
          <p className="text-sm text-muted-foreground">Automations need a signed-in workspace.</p>
        ) : q.isLoading ? (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        ) : q.isError || !q.data ? (
          <p className="text-sm text-destructive">
            {q.error instanceof Error ? q.error.message : "Couldn't load automations."}
          </p>
        ) : (
          <>
            {q.data.automations.map((a) => (
              <AutomationCard
                key={a.recipe}
                orgId={orgId}
                a={a}
                canEdit={q.data.canEdit}
                channels={q.data.channels}
                setup={q.data.setup}
              />
            ))}
            <TemplatesSection orgId={orgId} canEdit={q.data.canEdit} />
          </>
        )}
      </div>
    </>
  );
}
