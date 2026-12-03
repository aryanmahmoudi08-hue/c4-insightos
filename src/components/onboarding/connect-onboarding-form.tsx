import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useAuth } from "@/hooks/use-auth";
import { getOnboardingFormTokenFn } from "@/lib/onboarding-form.functions";

const appsScript = (
  url: string,
) => `// Ascend OS — send this Google Form's questions and every response to
// Mentee Onboarding. In the form: ⋮ menu → Apps Script. Paste this, save,
// then run "install" once and allow the permissions it asks for.
const ENDPOINT = "${url}";

function questions_() {
  return FormApp.getActiveForm().getItems()
    .filter(function (i) {
      var t = i.getType();
      return t !== FormApp.ItemType.SECTION_HEADER && t !== FormApp.ItemType.PAGE_BREAK &&
        t !== FormApp.ItemType.IMAGE && t !== FormApp.ItemType.VIDEO;
    })
    .map(function (i) { return i.getTitle(); });
}

function send_(body) {
  UrlFetchApp.fetch(ENDPOINT, {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify(body),
    muteHttpExceptions: true,
  });
}

function onFormSubmit(e) {
  const responses = {};
  e.response.getItemResponses().forEach(function (r) {
    responses[r.getItem().getTitle()] = r.getResponse();
  });
  send_({
    source: "google_form",
    submission_id: e.response.getId(),
    email: e.response.getRespondentEmail(),
    questions: questions_(),
    responses: responses,
  });
}

function install() {
  ScriptApp.newTrigger("onFormSubmit").forForm(FormApp.getActiveForm()).onFormSubmit().create();
  // Sends the question list now, so you can tag questions before anyone submits.
  send_({ source: "google_form", questions: questions_() });
}
`;

export function ConnectOnboardingFormSheet({
  open,
  onOpenChange,
  orgId,
  lastReceived,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  orgId: string | undefined;
  /** When and from what the form last delivered, if it ever has. */
  lastReceived: { source: string | null; at: string | null } | null;
}) {
  const { devBypass } = useAuth();
  const getToken = useServerFn(getOnboardingFormTokenFn);
  const qc = useQueryClient();
  const token = useQuery({
    queryKey: ["onboarding-form-token", orgId, devBypass],
    enabled: open && (devBypass || !!orgId),
    queryFn: async () =>
      devBypass ? { token: "0".repeat(48) } : getToken({ data: { orgId: orgId! } }),
  });
  const rotate = useMutation({
    mutationFn: () => getToken({ data: { orgId: orgId!, rotate: true } }),
    onSuccess: (r) => {
      qc.setQueryData(["onboarding-form-token", orgId, devBypass], r);
      toast.success("New link made — update it in your form. The old one no longer works.");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't make a new link"),
  });
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const url = token.data ? `${origin}/api/public/onboarding-form?token=${token.data.token}` : "";
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${what} copied`);
    } catch {
      toast.error("Couldn't copy — select it and copy by hand.");
    }
  };
  const sourceName = lastReceived?.source === "google_form" ? "Google Forms" : "Typeform";

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>Connect your onboarding form</SheetTitle>
        </SheetHeader>
        <div className="mt-4 space-y-6 text-sm">
          <p className="text-muted-foreground">
            Each submission becomes an intake here, linked to the mentee whose client record has the
            same email. The form's questions are pulled in automatically; then use{" "}
            <span className="font-medium text-foreground">Questions &amp; tags</span> to mark which
            are bottlenecks (red) and which to double down on (green).
          </p>
          <div className="rounded-md border border-border bg-muted/30 px-3 py-2 text-xs">
            {lastReceived?.at ? (
              <>
                Last heard from {sourceName} on {new Date(lastReceived.at).toLocaleString()}.
              </>
            ) : (
              <>Nothing received yet. After setting it up, send a test submission.</>
            )}
          </div>
          {token.isError ? (
            <p className="text-destructive">
              {token.error instanceof Error ? token.error.message : "Couldn't load the link."}
            </p>
          ) : (
            <div className="space-y-2">
              <Label className="text-xs">Your form's private link</Label>
              <div className="flex gap-2">
                <Input readOnly value={url} className="font-mono text-2xs" />
                <Button variant="outline" onClick={() => copy(url, "Link")} disabled={!url}>
                  Copy
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Anyone with this link can add intakes, so keep it inside your form settings.{" "}
                <button
                  type="button"
                  className="underline hover:text-foreground"
                  disabled={rotate.isPending || devBypass}
                  onClick={() => {
                    if (confirm("Make a new link? The current one stops working.")) rotate.mutate();
                  }}
                >
                  Make a new link
                </button>
              </p>
            </div>
          )}

          <Tabs defaultValue="typeform">
            <TabsList>
              <TabsTrigger value="typeform">Typeform</TabsTrigger>
              <TabsTrigger value="google">Google Forms</TabsTrigger>
            </TabsList>
            <TabsContent value="typeform" className="space-y-2 pt-2">
              <ol className="list-decimal space-y-1.5 pl-5 text-sm">
                <li>Open the onboarding form in Typeform → Connect → Webhooks.</li>
                <li>Add a webhook and paste the link above as the endpoint.</li>
                <li>
                  Turn it on, then fill in the form once yourself. Its questions show up here;
                  delete that test intake afterwards.
                </li>
              </ol>
              <p className="text-xs text-muted-foreground">
                Typeform resends a submission if it doesn't hear back; duplicates are ignored. Use
                this for the onboarding form only — your application form stays on its own
                connection in Integrations.
              </p>
            </TabsContent>
            <TabsContent value="google" className="space-y-2 pt-2">
              <ol className="list-decimal space-y-1.5 pl-5 text-sm">
                <li>Open the form in edit mode → ⋮ menu → Apps Script.</li>
                <li>Replace what's there with the script below and save.</li>
                <li>
                  Pick <code>install</code> in the function menu and press Run once; allow the
                  permissions. The form's questions show up here right away.
                </li>
              </ol>
              <div className="relative">
                <pre className="max-h-64 overflow-auto rounded-md border border-border bg-muted/40 p-3 text-3xs leading-relaxed">
                  {appsScript(url || "<your private link>")}
                </pre>
                <Button
                  size="sm"
                  variant="outline"
                  className="absolute right-2 top-2 h-7"
                  disabled={!url}
                  onClick={() => copy(appsScript(url), "Script")}
                >
                  Copy script
                </Button>
              </div>
            </TabsContent>
          </Tabs>
        </div>
      </SheetContent>
    </Sheet>
  );
}
