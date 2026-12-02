import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, Copy, Link2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { TopBar } from "@/components/app-sidebar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { EmptyState } from "@/components/empty-state";
import { useAuth, useCurrentOrg } from "@/hooks/use-auth";
import { useRole } from "@/hooks/use-role";
import { cn } from "@/lib/utils";
import { createRepLinkFn } from "@/lib/tracked-links.functions";
import {
  fetchWorkspaceSettings,
  updateWorkspaceSettingsFn,
} from "@/lib/workspace-settings.functions";
import {
  memberForTag,
  pageProblem,
  REP_CHANNELS,
  repTag,
  utmsOf,
  type CompanyPage,
} from "@/lib/rep-links";

export const Route = createFileRoute("/_authenticated/links")({
  head: () => ({ meta: [{ title: "Link builder | AscendOS" }] }),
  component: LinksPage,
});

// tracked_links / tracked_link_clicks are ahead of the generated types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sb = supabase as any;

type LinkRow = {
  id: string;
  token: string;
  destination_url: string;
  label: string | null;
  created_by: string | null;
  created_at: string;
};
type CreditedLead = {
  id: string;
  full_name: string | null;
  status: string | null;
  created_at: string;
  hidden: Record<string, string> | null;
};
type Member = { user_id: string; name: string };

type PageData = {
  pages: CompanyPage[];
  links: LinkRow[];
  clicks: Map<string, number>;
  leads: CreditedLead[];
  members: Member[];
};

/** Does this lead's UTM set match the link it would have come through? */
const leadMatchesLink = (lead: CreditedLead, utm: Record<string, string>) => {
  const h = lead.hidden ?? {};
  return (
    h.utm_term === utm.utm_term &&
    h.utm_campaign === utm.utm_campaign &&
    h.utm_source === utm.utm_source &&
    (h.utm_content ?? "") === (utm.utm_content ?? "")
  );
};

function mockData(userId: string): PageData {
  const pages: CompanyPage[] = [
    { id: "p1", name: "Free training VSL", url: "https://example.com/training" },
    { id: "p2", name: "Application", url: "https://example.com/apply" },
    { id: "p3", name: "Lead magnet: trading checklist", url: "https://example.com/checklist" },
  ];
  const tag = repTag("Dev", userId);
  const mk = (i: number, page: string, ch: string, src: string, med: string) => ({
    id: `l${i}`,
    token: `demo${i}abcd`,
    destination_url: `https://example.com/${page}?utm_source=${src}&utm_medium=${med}&utm_campaign=${page}&utm_term=${tag}`,
    label: `${pages.find((p) => p.url.endsWith(page))?.name ?? page} · ${ch}`,
    created_by: userId,
    created_at: new Date(Date.now() - i * 86400e3).toISOString(),
  });
  const links = [
    mk(1, "training", "Instagram DM", "instagram", "dm"),
    mk(2, "apply", "Text message", "sms", "sms"),
    mk(3, "checklist", "TikTok DM", "tiktok", "dm"),
  ];
  const leads: CreditedLead[] = ["Jordan Ellis", "Sam Whitfield", "Casey Nguyen"].map((n, i) => ({
    id: `cl${i}`,
    full_name: n,
    status: ["Opt-In", "Call Booked", "Closed"][i],
    created_at: new Date(Date.now() - i * 43200e3).toISOString(),
    hidden: {
      utm_term: tag,
      utm_campaign: i === 2 ? "apply" : "training",
      utm_source: i === 2 ? "sms" : "instagram",
    },
  }));
  return {
    pages,
    links,
    clicks: new Map([
      ["l1", 14],
      ["l2", 3],
    ]),
    leads,
    members: [{ user_id: userId, name: "Dev" }],
  };
}

function LinksPage() {
  const { user, devBypass } = useAuth();
  const { data: org } = useCurrentOrg();
  const orgId = org?.org_id;
  const userId = user?.id ?? "";
  const { canManage, isAdmin, roles } = useRole();
  const qc = useQueryClient();
  const createFn = useServerFn(createRepLinkFn);
  const updateSettings = useServerFn(updateWorkspaceSettingsFn);

  const [pageId, setPageId] = useState("");
  const [channel, setChannel] = useState(REP_CHANNELS[0].key);
  const [content, setContent] = useState("");
  const [made, setMade] = useState<{ token: string; destinationUrl: string } | null>(null);
  const [everyone, setEveryone] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const data = useQuery({
    queryKey: ["rep-links", orgId, devBypass],
    enabled: devBypass || !!orgId,
    queryFn: async (): Promise<PageData> => {
      if (devBypass) return mockData(userId || "00000000-0000-4000-8000-000000000000");
      const settings = await fetchWorkspaceSettings(supabase, orgId!);
      const { data: links, error } = await sb
        .from("tracked_links")
        .select("id, token, destination_url, label, created_by, created_at")
        .eq("org_id", orgId!)
        .eq("kind", "rep_link")
        .order("created_at", { ascending: false })
        .limit(1000);
      if (error) throw error;
      const rows = (links ?? []) as LinkRow[];
      const clicks = new Map<string, number>();
      if (rows.length) {
        const { data: c } = await sb
          .from("tracked_link_clicks")
          .select("link_id")
          .eq("org_id", orgId!)
          .in(
            "link_id",
            rows.map((r) => r.id),
          );
        for (const r of (c ?? []) as { link_id: string }[])
          clicks.set(r.link_id, (clicks.get(r.link_id) ?? 0) + 1);
      }
      // Leads that arrived with a rep tag. Typeform stores every hidden
      // field it was sent on application_data.hidden.
      const { data: leads } = await sb
        .from("leads")
        .select("id, full_name, status, created_at, hidden:application_data->hidden")
        .eq("org_id", orgId!)
        .not("application_data->hidden->>utm_term", "is", null)
        .order("created_at", { ascending: false })
        .limit(5000);
      const { data: mem } = await sb.from("memberships").select("user_id").eq("org_id", orgId!);
      const ids = ((mem ?? []) as { user_id: string }[]).map((m) => m.user_id);
      const { data: profs } = ids.length
        ? await sb.from("profiles").select("id, display_name").in("id", ids)
        : { data: [] };
      const names = new Map(
        ((profs ?? []) as { id: string; display_name: string | null }[]).map((p) => [
          p.id,
          p.display_name ?? "Unnamed",
        ]),
      );
      return {
        pages: settings.links.pages,
        links: rows,
        clicks,
        leads: (leads ?? []) as CreditedLead[],
        members: ids.map((id) => ({ user_id: id, name: names.get(id) ?? "Unnamed" })),
      };
    },
  });

  const pages = data.data?.pages ?? [];
  const activePage = pages.find((p) => p.id === pageId) ?? pages[0] ?? null;
  const isViewer = roles.length > 0 && roles.every((r) => r === "viewer");
  const myName = data.data?.members.find((m) => m.user_id === userId)?.name ?? null;
  const myTag = userId ? repTag(myName, userId) : "";

  const create = useMutation({
    mutationFn: async () => {
      if (devBypass) throw new Error("Sign in to make links — dev preview is read-only.");
      return createFn({
        data: { orgId: orgId!, pageId: activePage!.id, channel, content: content || null },
      });
    },
    onSuccess: (res) => {
      setMade(res);
      setContent("");
      qc.invalidateQueries({ queryKey: ["rep-links"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't make the link"),
  });

  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const shortUrl = (token: string) => `${origin}/l/${token}`;
  const copy = async (token: string) => {
    try {
      await navigator.clipboard.writeText(shortUrl(token));
      setCopied(token);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      toast.error("Couldn't copy — select the link and copy it by hand.");
    }
  };

  const showAll = canManage && everyone;
  const rows = useMemo(() => {
    const d = data.data;
    if (!d) return [];
    return d.links
      .filter((l) => showAll || l.created_by === userId)
      .map((l) => {
        const utm = utmsOf(l.destination_url);
        return {
          ...l,
          utm,
          clicks: d.clicks.get(l.id) ?? 0,
          leads: d.leads.filter((lead) => leadMatchesLink(lead, utm)).length,
          rep: d.members.find((m) => m.user_id === l.created_by)?.name ?? "Former member",
        };
      });
  }, [data.data, showAll, userId]);

  const myLeads = useMemo(
    () => (data.data?.leads ?? []).filter((l) => l.hidden?.utm_term && l.hidden.utm_term === myTag),
    [data.data?.leads, myTag],
  );

  const byRep = useMemo(() => {
    const d = data.data;
    if (!d || !canManage) return [];
    const out = new Map<string, { name: string; links: number; clicks: number; leads: number }>();
    const row = (id: string) => {
      const name = d.members.find((m) => m.user_id === id)?.name ?? "Former member";
      if (!out.has(id)) out.set(id, { name, links: 0, clicks: 0, leads: 0 });
      return out.get(id)!;
    };
    for (const l of d.links) {
      if (!l.created_by) continue;
      const r = row(l.created_by);
      r.links += 1;
      r.clicks += d.clicks.get(l.id) ?? 0;
    }
    for (const lead of d.leads) {
      const m = memberForTag(lead.hidden?.utm_term, d.members);
      if (m) row(m.user_id).leads += 1;
    }
    return [...out.values()].sort((a, b) => b.leads - a.leads || b.clicks - a.clicks);
  }, [data.data, canManage]);

  return (
    <>
      <TopBar
        title="Link builder"
        subtitle="Links to the company's pages, tagged to you, so the leads they bring in count as yours."
      />
      <main className="mx-auto max-w-5xl space-y-8 p-4 md:p-6">
        <section className="rounded-xl border border-border bg-card p-4 md:p-5">
          <h2 className="text-base font-semibold">Make a link</h2>
          {pages.length === 0 ? (
            <EmptyState
              icon={<Link2 className="h-4 w-4" />}
              title="No company pages yet"
              description={
                isAdmin
                  ? "Add the pages reps send people to — your VSL, application, lead magnets — in Company pages below."
                  : "An admin needs to add the company's pages (VSL, application, lead magnets) before you can make links."
              }
            />
          ) : (
            <div className="mt-3 space-y-4">
              <div className="grid gap-3 md:grid-cols-[1fr_200px_200px_auto] md:items-end">
                <Field label="Page">
                  <Select value={activePage?.id ?? ""} onValueChange={setPageId}>
                    <SelectTrigger aria-label="Page">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {pages.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Sending it by">
                  <Select value={channel} onValueChange={setChannel}>
                    <SelectTrigger aria-label="Sending it by">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {REP_CHANNELS.map((c) => (
                        <SelectItem key={c.key} value={c.key}>
                          {c.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Note (optional)">
                  <Input
                    value={content}
                    maxLength={60}
                    placeholder="e.g. story reply"
                    onChange={(e) => setContent(e.target.value)}
                  />
                </Field>
                <Button
                  onClick={() => create.mutate()}
                  disabled={create.isPending || !activePage || isViewer}
                >
                  Make link
                </Button>
              </div>
              {made && (
                <div className="flex flex-wrap items-center gap-3 rounded-lg border border-accent/40 bg-accent/5 p-3">
                  <code className="min-w-0 flex-1 truncate text-sm font-medium">
                    {shortUrl(made.token)}
                  </code>
                  <Button size="sm" onClick={() => copy(made.token)}>
                    {copied === made.token ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span className="ml-1.5">{copied === made.token ? "Copied" : "Copy link"}</span>
                  </Button>
                  <div
                    className="w-full truncate text-xs text-muted-foreground"
                    title={made.destinationUrl}
                  >
                    Opens {made.destinationUrl}
                  </div>
                </div>
              )}
              {myTag && (
                <p className="text-xs text-muted-foreground">
                  Your links carry the tag{" "}
                  <code className="rounded bg-muted px-1 py-0.5 text-foreground">{myTag}</code>. A
                  lead whose application arrives with it is counted as yours.
                </p>
              )}
            </div>
          )}
        </section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold">
                {showAll ? "Everyone's links" : "Your links"}
              </h2>
              <p className="text-sm text-muted-foreground">
                Clicks are real opens of the short link. Leads are applications that came in with
                the link's tags.
              </p>
            </div>
            {canManage && (
              <div className="flex rounded-md border border-border p-0.5 text-xs">
                {[
                  [false, "Mine"],
                  [true, "Everyone"],
                ].map(([v, label]) => (
                  <button
                    key={String(label)}
                    type="button"
                    onClick={() => setEveryone(v as boolean)}
                    className={cn(
                      "rounded px-2.5 py-1",
                      everyone === v ? "bg-muted font-medium" : "text-muted-foreground",
                    )}
                  >
                    {label as string}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full text-sm">
              <thead className="border-b border-border text-left text-xs text-muted-foreground">
                <tr>
                  <th className="p-3 font-medium">Link</th>
                  {showAll && <th className="p-3 font-medium">Rep</th>}
                  <th className="p-3 text-right font-medium">Clicks</th>
                  <th className="p-3 text-right font-medium">Leads</th>
                  <th className="p-3 font-medium">Made</th>
                  <th className="p-3" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-border first:border-t-0">
                    <td className="max-w-[320px] p-3">
                      <div className="truncate font-medium">{r.label ?? "Link"}</div>
                      <div className="truncate text-xs text-muted-foreground">/l/{r.token}</div>
                    </td>
                    {showAll && <td className="p-3 text-muted-foreground">{r.rep}</td>}
                    <td className="p-3 text-right tabular-nums">{r.clicks}</td>
                    <td className="p-3 text-right tabular-nums">{r.leads}</td>
                    <td className="whitespace-nowrap p-3 text-xs text-muted-foreground">
                      {new Date(r.created_at).toLocaleDateString()}
                    </td>
                    <td className="p-3 text-right">
                      <Button size="sm" variant="ghost" onClick={() => copy(r.token)}>
                        {copied === r.token ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        <span className="sr-only">Copy link</span>
                      </Button>
                    </td>
                  </tr>
                ))}
                {!data.isLoading && rows.length === 0 && (
                  <tr>
                    <td
                      colSpan={showAll ? 6 : 5}
                      className="p-8 text-center text-sm text-muted-foreground"
                    >
                      No links yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {myLeads.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-base font-semibold">Leads from your links</h2>
            <ul className="divide-y divide-border rounded-xl border border-border bg-card">
              {myLeads.slice(0, 25).map((l) => (
                <li key={l.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {l.full_name ?? "Unnamed lead"}
                  </span>
                  <span className="text-xs text-muted-foreground">{l.status ?? "—"}</span>
                  <span className="w-24 text-right text-xs text-muted-foreground">
                    {new Date(l.created_at).toLocaleDateString()}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {canManage && byRep.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-base font-semibold">By rep</h2>
            <div className="overflow-x-auto rounded-xl border border-border bg-card">
              <table className="w-full text-sm">
                <thead className="border-b border-border text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="p-3 font-medium">Rep</th>
                    <th className="p-3 text-right font-medium">Links</th>
                    <th className="p-3 text-right font-medium">Clicks</th>
                    <th className="p-3 text-right font-medium">Leads</th>
                  </tr>
                </thead>
                <tbody>
                  {byRep.map((r) => (
                    <tr key={r.name} className="border-t border-border first:border-t-0">
                      <td className="p-3 font-medium">{r.name}</td>
                      <td className="p-3 text-right tabular-nums">{r.links}</td>
                      <td className="p-3 text-right tabular-nums">{r.clicks}</td>
                      <td className="p-3 text-right tabular-nums">{r.leads}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {isAdmin && (
          <CompanyPages
            pages={pages}
            onSave={async (next) => {
              if (devBypass) throw new Error("Sign in to edit pages — dev preview is read-only.");
              await updateSettings({ data: { orgId: orgId!, links: { pages: next } } });
              qc.invalidateQueries({ queryKey: ["rep-links"] });
            }}
          />
        )}
      </main>
    </>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function CompanyPages({
  pages,
  onSave,
}: {
  pages: CompanyPage[];
  onSave: (pages: CompanyPage[]) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const save = useMutation({
    mutationFn: onSave,
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't save"),
  });
  const problem = name || url ? pageProblem({ name, url }, pages) : null;

  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-base font-semibold">Company pages</h2>
        <p className="text-sm text-muted-foreground">
          The pages reps can link to. Only admins see this.
        </p>
      </div>
      <div className="divide-y divide-border rounded-xl border border-border bg-card">
        {pages.map((p) => (
          <div key={p.id} className="flex items-center gap-3 px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{p.name}</div>
              <div className="truncate text-xs text-muted-foreground">{p.url}</div>
            </div>
            <Button
              size="sm"
              variant="ghost"
              disabled={save.isPending}
              aria-label={`Remove ${p.name}`}
              onClick={() => {
                if (!confirm(`Remove "${p.name}"? Links already made keep working.`)) return;
                save.mutate(pages.filter((x) => x.id !== p.id));
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap items-start gap-2 p-3">
          <Input
            value={name}
            maxLength={80}
            placeholder="Name, e.g. Free training VSL"
            className="min-w-[180px] flex-1"
            onChange={(e) => setName(e.target.value)}
          />
          <Input
            value={url}
            placeholder="https://…"
            className="min-w-[220px] flex-[2]"
            onChange={(e) => setUrl(e.target.value)}
          />
          <Button
            variant="outline"
            disabled={save.isPending || !name || !url || !!problem}
            onClick={() =>
              save.mutate(
                [
                  ...pages,
                  { id: crypto.randomUUID().slice(0, 8), name: name.trim(), url: url.trim() },
                ],
                {
                  onSuccess: () => {
                    setName("");
                    setUrl("");
                    toast.success("Page added");
                  },
                },
              )
            }
          >
            <Plus className="h-4 w-4" />
            <span className="ml-1">Add page</span>
          </Button>
          {problem && <p className="w-full text-xs text-destructive">{problem}</p>}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        For a link's leads to be credited, the application form on the page has to receive the
        link's tags. In Typeform: add hidden fields <code>utm_source</code>, <code>utm_medium</code>
        , <code>utm_campaign</code>, <code>utm_term</code> and <code>utm_content</code>, and have
        the page pass its URL parameters to the form (the embed's “transitive search params”).
        Clicks are counted either way.
      </p>
    </section>
  );
}
