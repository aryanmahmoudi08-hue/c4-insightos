/**
 * Saved texts and emails reps insert from the Inbox reply box. Managers write
 * them here; the same {fields} as automations are filled in for the lead.
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Loader2, Mail, MessageSquare, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { FIELDS, TEMPLATE_FIELDS } from "@/lib/automations";
import { deleteTemplateFn, listTemplatesFn, saveTemplateFn } from "@/lib/automations.functions";

type Draft = {
  id?: string;
  name: string;
  channel: "sms" | "email";
  subject: string;
  body: string;
};
const EMPTY: Draft = { name: "", channel: "sms", subject: "", body: "" };

export function TemplatesSection({ orgId, canEdit }: { orgId: string; canEdit: boolean }) {
  const qc = useQueryClient();
  const list = useServerFn(listTemplatesFn);
  const save = useServerFn(saveTemplateFn);
  const remove = useServerFn(deleteTemplateFn);
  const [draft, setDraft] = useState<Draft | null>(null);
  const key = ["message-templates", orgId];
  const q = useQuery({ queryKey: key, queryFn: () => list({ data: { orgId } }) });
  const refresh = () => qc.invalidateQueries({ queryKey: key });

  const doSave = useMutation({
    mutationFn: (d: Draft) =>
      save({
        data: {
          orgId,
          template: {
            id: d.id,
            name: d.name,
            channel: d.channel,
            subject: d.channel === "email" ? d.subject : null,
            body: d.body,
          },
        },
      }),
    onSuccess: () => {
      toast.success("Template saved");
      setDraft(null);
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const doDelete = useMutation({
    mutationFn: (id: string) => remove({ data: { orgId, id } }),
    onSuccess: () => {
      toast.success("Template deleted");
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const templates = q.data ?? [];
  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Message templates</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Reps insert these from the Inbox reply box, filled in for the lead they're writing to.
          </p>
        </div>
        {canEdit && !draft && (
          <Button size="sm" variant="outline" onClick={() => setDraft(EMPTY)}>
            <Plus className="mr-1 h-3.5 w-3.5" /> New template
          </Button>
        )}
      </div>

      {draft && (
        <div className="space-y-2 rounded-lg border border-border bg-background/40 p-3">
          <div className="flex flex-wrap gap-2">
            <Input
              className="h-8 min-w-48 flex-1 text-sm"
              placeholder="Name, e.g. Missed you on the call"
              aria-label="Template name"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
            <div className="flex rounded-md border border-border p-0.5" role="radiogroup">
              {(["sms", "email"] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={draft.channel === c}
                  onClick={() => setDraft({ ...draft, channel: c })}
                  className={cn(
                    "rounded px-2.5 py-1 text-xs",
                    draft.channel === c ? "bg-muted text-foreground" : "text-muted-foreground",
                  )}
                >
                  {c === "sms" ? "Text" : "Email"}
                </button>
              ))}
            </div>
          </div>
          {draft.channel === "email" && (
            <Input
              className="h-8 text-sm"
              placeholder="Subject"
              aria-label="Subject"
              value={draft.subject}
              onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
            />
          )}
          <Textarea
            rows={draft.channel === "email" ? 6 : 3}
            className="text-sm"
            placeholder="Hi {first_name}, …"
            aria-label="Template message"
            value={draft.body}
            onChange={(e) => setDraft({ ...draft, body: e.target.value })}
          />
          <div className="flex flex-wrap gap-1">
            {TEMPLATE_FIELDS.map((f) => [f, FIELDS[f]] as const).map(([f, label]) => (
              <button
                key={f}
                type="button"
                title={label}
                onClick={() => setDraft({ ...draft, body: `${draft.body}{${f}}` })}
                className="rounded border border-border px-1.5 py-0.5 font-mono text-3xs text-muted-foreground hover:text-foreground"
              >
                {`{${f}}`}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={doSave.isPending || !draft.name.trim() || !draft.body.trim()}
              onClick={() => doSave.mutate(draft)}
            >
              {doSave.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Save template
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {q.isLoading ? (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      ) : templates.length === 0 ? (
        <p className="text-xs text-muted-foreground">No templates yet.</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {templates.map((t) => (
            <li key={t.id} className="flex items-start gap-3 px-3 py-2 text-sm">
              {t.channel === "sms" ? (
                <MessageSquare className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              ) : (
                <Mail className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              )}
              <div className="min-w-0 flex-1">
                <div className="font-medium">{t.name}</div>
                <div className="line-clamp-2 whitespace-pre-wrap text-xs text-muted-foreground">
                  {t.subject ? `${t.subject} · ` : ""}
                  {t.body}
                </div>
              </div>
              {canEdit && (
                <div className="flex shrink-0 gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2"
                    aria-label={`Edit ${t.name}`}
                    onClick={() =>
                      setDraft({
                        id: t.id,
                        name: t.name,
                        channel: t.channel,
                        subject: t.subject ?? "",
                        body: t.body,
                      })
                    }
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2"
                    aria-label={`Delete ${t.name}`}
                    onClick={() => {
                      if (confirm(`Delete "${t.name}"?`)) doDelete.mutate(t.id);
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
