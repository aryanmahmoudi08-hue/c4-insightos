import { createFileRoute, Link } from "@tanstack/react-router";
import { Eye, RotateCcw, SlidersHorizontal } from "lucide-react";
import { TopBar } from "@/components/app-sidebar";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useCardLayout } from "@/hooks/use-card-layout";
import { useRole } from "@/hooks/use-role";
import { CARD_SOURCES, EMPTY_LAYOUT } from "@/lib/card-layout";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth, useCurrentOrg } from "@/hooks/use-auth";
import { updateWorkspaceSettingsFn } from "@/lib/workspace-settings.functions";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/customize")({
  head: () => ({ meta: [{ title: "Pages & cards | AscendOS" }] }),
  component: CustomizePage,
});

/** "cash-collected-30d" → "Cash collected 30d". */
const human = (key: string) => {
  const s = key.replace(/-/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** "/closer" → "Closer", "/dashboard" → "Main Hub". */
const PAGE_NAMES: Record<string, string> = { "/dashboard": "Main Hub", "/home": "Home" };
const pageName = (path: string) =>
  PAGE_NAMES[path] ??
  path
    .replace(/^\//, "")
    .split(/[-/]/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");

function CustomizePage() {
  const cardLayout = useCardLayout();
  const { isAdmin } = useRole();
  const { data: org } = useCurrentOrg();
  const { devBypass } = useAuth();
  const orgId = (org as { org_id?: string } | undefined)?.org_id;
  const qc = useQueryClient();
  const update = useServerFn(updateWorkspaceSettingsFn);
  const reset = useMutation({
    mutationFn: () => update({ data: { orgId: orgId!, layout: EMPTY_LAYOUT } }),
    onSuccess: (saved) => {
      qc.setQueryData(["workspace-settings", orgId, devBypass], saved);
      toast.success("Every card is showing again");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't reset"),
  });

  if (!isAdmin || !cardLayout)
    return (
      <>
        <TopBar title="Pages & cards" />
        <p className="p-6 text-sm text-muted-foreground">
          Only owners and admins can change which cards the workspace shows.
        </p>
      </>
    );

  const { layout, connected } = cardLayout;
  const pageHides = Object.entries(layout.hiddenCards).filter(([, ks]) => ks.length);
  const bandHides = Object.entries(layout.hiddenBands).filter(([, ks]) => ks.length);
  const nothingHidden = !pageHides.length && !bandHides.length && !layout.hiddenEverywhere.length;
  // One row per integration, even where two card families share one.
  const sources = CARD_SOURCES.filter(
    (s, i, all) => all.findIndex((x) => x.integration === s.integration) === i,
  );

  return (
    <>
      <TopBar
        title="Pages & cards"
        subtitle="Choose what the workspace shows. Changes apply to everyone on the team."
      />
      <div className="mx-auto max-w-4xl space-y-8 p-4 md:p-6">
        <section className="space-y-3">
          <div>
            <h2 className="text-base font-semibold">Integrations you use</h2>
            <p className="text-sm text-muted-foreground">
              Turn one off and every card it feeds is hidden on every page — for tools the business
              doesn't use. Cards for an integration you do use but haven't connected show “Not
              tracked” with a Connect button.
            </p>
          </div>
          <div className="divide-y divide-border rounded-xl border border-border bg-card">
            {sources.map((s) => {
              const on = !layout.hiddenIntegrations.includes(s.integration);
              return (
                <div key={s.integration} className="flex items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">
                      {s.label.replace(/^a /, "").replace(/^./, (c) => c.toUpperCase())}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {connected.has(s.integration) ? "Connected" : "Not connected"}
                    </div>
                  </div>
                  {!connected.has(s.integration) && on && (
                    <Link
                      to="/integrations"
                      search={{ connect: s.integration }}
                      className="text-xs text-accent hover:underline"
                    >
                      Connect
                    </Link>
                  )}
                  <Switch
                    checked={on}
                    onCheckedChange={() => cardLayout.hideIntegration(s.integration)}
                    aria-label={`Show ${s.label} cards`}
                  />
                </div>
              );
            })}
          </div>
        </section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold">Hidden cards and sections</h2>
              <p className="text-sm text-muted-foreground">
                To hide something, open the page and press{" "}
                <span className="inline-flex items-center gap-1 font-medium text-foreground">
                  <SlidersHorizontal className="h-3.5 w-3.5" /> Customize
                </span>{" "}
                in the top bar.
              </p>
            </div>
            {!nothingHidden && (
              <Button
                size="sm"
                variant="outline"
                disabled={reset.isPending}
                onClick={() => {
                  if (confirm("Show every hidden card and section again?")) reset.mutate();
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span className="ml-1.5">Show everything</span>
              </Button>
            )}
          </div>

          {nothingHidden ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              Nothing is hidden.
            </div>
          ) : (
            <div className="divide-y divide-border rounded-xl border border-border bg-card">
              {layout.hiddenEverywhere.map((k) => (
                <HiddenRow
                  key={`e:${k}`}
                  what={human(k)}
                  where="Every page"
                  onShow={() => cardLayout.hideCard("/", k, "everywhere")}
                />
              ))}
              {pageHides.flatMap(([page, keys]) =>
                keys.map((k) => (
                  <HiddenRow
                    key={`p:${page}:${k}`}
                    what={human(k)}
                    where={pageName(page)}
                    onShow={() => cardLayout.hideCard(page, k, "page")}
                  />
                )),
              )}
              {bandHides.flatMap(([page, keys]) =>
                keys.map((k) => (
                  <HiddenRow
                    key={`b:${page}:${k}`}
                    what={`${human(k)} (section)`}
                    where={pageName(page)}
                    onShow={() => cardLayout.hideBand(page, k)}
                  />
                )),
              )}
            </div>
          )}
        </section>
      </div>
    </>
  );
}

function HiddenRow({ what, where, onShow }: { what: string; where: string; onShow: () => void }) {
  return (
    <div className="flex items-center gap-3 px-4 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm">{what}</div>
        <div className="text-xs text-muted-foreground">{where}</div>
      </div>
      <Button size="sm" variant="ghost" onClick={onShow}>
        <Eye className="h-3.5 w-3.5" />
        <span className="ml-1.5">Show</span>
      </Button>
    </div>
  );
}
