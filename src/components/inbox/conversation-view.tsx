/**
 * One lead's conversation: who has the lead, the whole thread (texts, emails,
 * calls, team notes and their journey, oldest at the top), and the box to reply.
 * Used on the Inbox page and on the lead's Conversation tab.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  ChevronRight,
  Loader2,
  Lock,
  Mail,
  MessageSquare,
  Phone,
  Send,
  StickyNote,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { CallLeadButton } from "@/components/dialer/call-lead-button";
import { FeatureOff, useFeatureReady } from "@/hooks/use-server-features";
import { cn } from "@/lib/utils";
import {
  addLeadNoteFn,
  claimLeadFn,
  getConversationFn,
  releaseClaimFn,
  sendLeadEmailFn,
  sendLeadTextFn,
} from "@/lib/conversation.functions";
import { buildConversation } from "@/lib/conversation";
import type { ConversationResult } from "@/lib/conversation.server";
import { preReplyIssues } from "@/lib/comms/sms-rules";
import { replySubject } from "@/lib/comms/email-rules";
import { ClaimBar } from "./claim-bar";
import { ThreadItems } from "./thread-items";
import { TemplatePicker } from "./template-picker";

type Show = "all" | "messages" | "journey";
type Mode = "text" | "email" | "call" | "note";

const MOCK_NOTICE = "Mock Data is on. Nothing was sent or saved.";

export function ConversationView({
  orgId,
  leadId,
  className,
  demo,
  onOpenLead,
}: {
  orgId: string;
  leadId: string;
  className?: string;
  /** Shows the lead's name at the top; clicking it calls this (the Inbox
   *  opens the lead pop-up). Left out where the lead is already on screen. */
  onOpenLead?: () => void;
  /** Mock Data: show this fixture instead of loading, and send nothing.
   *  null = Mock Data is on but this lead isn't one of its leads. */
  demo?: ConversationResult | null;
}) {
  const isDemo = demo !== undefined;
  const qc = useQueryClient();
  const get = useServerFn(getConversationFn);
  const claim = useServerFn(claimLeadFn);
  const release = useServerFn(releaseClaimFn);
  const sendText = useServerFn(sendLeadTextFn);
  const sendEmail = useServerFn(sendLeadEmailFn);
  const addNote = useServerFn(addLeadNoteFn);
  // Mock Data shows the composer as it looks once texting and email are set up.
  const textingReady = useFeatureReady("texting") || isDemo;
  const emailReady = useFeatureReady("email") || isDemo;

  const [show, setShow] = useState<Show>("all");
  const [mode, setMode] = useState<Mode>("text");
  const [draft, setDraft] = useState("");
  const [subject, setSubject] = useState("");
  const bottom = useRef<HTMLDivElement>(null);

  const key = ["conversation", orgId, leadId];
  const live = useQuery({
    queryKey: key,
    enabled: !isDemo,
    queryFn: () => get({ data: { orgId, leadId } }),
    refetchInterval: 15_000,
  });
  const q = isDemo
    ? {
        data: demo ?? undefined,
        isLoading: false,
        isError: !demo,
        error: demo ? null : new Error("This lead isn't part of the mock data."),
        dataUpdatedAt: 0,
      }
    : live;
  const refresh = () => {
    if (isDemo) return;
    qc.invalidateQueries({ queryKey: key });
    qc.invalidateQueries({ queryKey: ["inbox", orgId] });
  };

  const items = useMemo(
    () =>
      q.data?.thread
        ? buildConversation(q.data.thread.steps, q.data.thread.messages, { show })
        : [],
    [q.data, show],
  );
  // Opening a thread marks it read; let the list catch up.
  useEffect(() => {
    if (!isDemo && q.dataUpdatedAt) qc.invalidateQueries({ queryKey: ["inbox", orgId] });
  }, [leadId, q.dataUpdatedAt === 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const count = q.data?.thread?.messages.length ?? 0;
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [leadId, count, show]);

  const mockOnly = () => {
    throw new Error(MOCK_NOTICE);
  };
  const doClaim = useMutation({
    mutationFn: () => (isDemo ? mockOnly() : claim({ data: { orgId, leadId } })),
    onSuccess: () => {
      toast.success("It's yours. Text or call them within 5 minutes to keep it.");
      refresh();
    },
    onError: (e: Error) => {
      toast.error(e.message);
      refresh();
    },
  });
  const doRelease = useMutation({
    mutationFn: () => (isDemo ? mockOnly() : release({ data: { orgId, leadId } })),
    onSuccess: () => {
      toast.success("Back in the pool for someone else.");
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const send = useMutation({
    mutationFn: async () => {
      if (isDemo) mockOnly();
      const body = draft.trim();
      if (mode === "note") await addNote({ data: { orgId, leadId, body } });
      else if (mode === "email")
        await sendEmail({ data: { orgId, leadId, subject: subject.trim(), body } });
      else await sendText({ data: { orgId, leadId, body } });
    },
    onSuccess: () => {
      setDraft("");
      if (mode === "note") toast.success("Note added");
      if (mode === "email") toast.success("Email sent");
      refresh();
    },
    onError: (e: Error) => {
      toast.error(e.message);
      refresh();
    },
  });

  if (q.isLoading)
    return (
      <div className={cn("grid place-items-center p-10 text-xs text-muted-foreground", className)}>
        <Loader2 className="h-4 w-4 animate-spin" />
      </div>
    );
  if (q.isError || !q.data)
    return (
      <p className={cn("p-4 text-xs text-destructive", className)}>
        {q.error instanceof Error ? q.error.message : "Couldn't load this conversation."}
      </p>
    );

  const { lead, access, thread } = q.data;
  const firstText = !!thread && !thread.hasReplied;
  const issues = mode === "text" && firstText && draft.trim() ? preReplyIssues(draft, false) : [];
  const canSend =
    !!draft.trim() &&
    !send.isPending &&
    (mode === "note"
      ? access.canView
      : mode === "email"
        ? access.canMessage && !!subject.trim()
        : access.canMessage && issues.length === 0);
  const pickMode = (m: Mode) => {
    setMode(m);
    if (m === "email" && !subject && thread?.lastSubject)
      setSubject(replySubject(thread.lastSubject));
  };

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      {onOpenLead && (
        <button
          type="button"
          onClick={onOpenLead}
          className="group flex items-center gap-1 border-b border-border px-4 py-2.5 text-left"
          title="Open this lead"
        >
          <span className="truncate text-sm font-semibold group-hover:underline group-hover:underline-offset-2">
            {lead.name}
          </span>
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground group-hover:text-foreground" />
        </button>
      )}
      <ClaimBar
        claim={q.data.claim}
        access={access}
        onClaim={() => doClaim.mutate()}
        onRelease={() => doRelease.mutate()}
        busy={doClaim.isPending || doRelease.isPending}
        onExpire={refresh}
      />

      {!thread ? (
        <div className="m-4 flex items-start gap-3 rounded-lg border border-border bg-muted/20 p-4 text-sm">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <div>
            <div className="font-medium">{lead.name}</div>
            <div className="text-muted-foreground">{access.reason}</div>
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-4 py-2">
            {(
              [
                ["all", "Everything"],
                ["messages", "Messages"],
                ["journey", "Journey"],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                type="button"
                onClick={() => setShow(v)}
                aria-pressed={show === v}
                className={cn(
                  "rounded-full border px-2.5 py-1 text-2xs transition-colors",
                  show === v
                    ? "border-foreground bg-foreground text-background"
                    : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
            {thread.optedOut && (
              <span className="ml-auto text-2xs text-destructive">Opted out of texts</span>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
            {items.length ? (
              <ThreadItems items={items} orgId={orgId} />
            ) : (
              <p className="py-10 text-center text-xs text-muted-foreground">
                {show === "messages"
                  ? "No messages with this lead yet."
                  : "Nothing recorded for this lead yet."}
              </p>
            )}
            <div ref={bottom} />
          </div>

          <div className="space-y-2 border-t border-border bg-card/60 px-4 py-3 max-md:pr-20">
            <div className="flex flex-wrap gap-1" role="tablist" aria-label="How to reach them">
              {(
                [
                  ["text", "Text", MessageSquare],
                  ["email", "Email", Mail],
                  ["call", "Call", Phone],
                  ["note", "Team note", StickyNote],
                ] as const
              ).map(([m, label, Icon]) => (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={mode === m}
                  onClick={() => pickMode(m)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs",
                    mode === m
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              ))}
              {!isDemo &&
                access.canMessage &&
                ((mode === "text" && textingReady && !thread.optedOut) ||
                  (mode === "email" && emailReady && !!lead.email && !thread.emailBlocked)) && (
                  <TemplatePicker
                    orgId={orgId}
                    leadId={leadId}
                    channel={mode === "email" ? "email" : "sms"}
                    onPick={(t) => {
                      setDraft(t.body);
                      if (mode === "email" && t.subject) setSubject(t.subject);
                    }}
                  />
                )}
            </div>

            {mode === "call" ? (
              isDemo ? (
                <p className="text-xs text-muted-foreground">
                  Calling is off while Mock Data is on, so no real number is dialed.
                </p>
              ) : access.canMessage ? (
                <div className="flex flex-wrap items-center gap-3">
                  <CallLeadButton leadId={lead.id} phone={lead.phone} />
                  <span className="text-2xs text-muted-foreground">
                    {access.claimsOnContact
                      ? "Calling claims this lead for you."
                      : "Calls from the browser dialer and is recorded."}
                  </span>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">{access.reason}</p>
              )
            ) : mode === "email" && !emailReady ? (
              <FeatureOff feature="email" />
            ) : mode === "email" && !access.canMessage ? (
              <p className="text-xs text-muted-foreground">{access.reason}</p>
            ) : mode === "email" && !lead.email ? (
              <p className="text-xs text-muted-foreground">
                No email address for {lead.name.split(" ")[0]}. Add one on their lead.
              </p>
            ) : mode === "email" && thread.emailBlocked ? (
              <p className="text-xs text-muted-foreground">{thread.emailBlocked}</p>
            ) : mode === "text" && !textingReady ? (
              <FeatureOff feature="texting" />
            ) : mode === "text" && !access.canMessage ? (
              <p className="text-xs text-muted-foreground">{access.reason}</p>
            ) : mode === "text" && thread.optedOut ? (
              <p className="text-xs text-muted-foreground">
                They replied STOP. They can't be texted until they reply START.
              </p>
            ) : (
              <>
                {mode === "email" && (
                  <Input
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Subject"
                    maxLength={200}
                    aria-label="Subject"
                    className="h-8 text-sm"
                  />
                )}
                <div className="flex items-end gap-2">
                  <Textarea
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && canSend) send.mutate();
                    }}
                    placeholder={
                      mode === "note"
                        ? `Note for the team. ${lead.name.split(" ")[0]} never sees it.`
                        : mode === "email"
                          ? `Email ${lead.name.split(" ")[0]}…`
                          : `Text ${lead.name.split(" ")[0]}…`
                    }
                    className="min-h-[44px] flex-1 resize-none text-sm"
                    rows={mode === "email" ? 5 : 2}
                  />
                  <Button onClick={() => send.mutate()} disabled={!canSend}>
                    {send.isPending ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : mode === "note" ? (
                      <StickyNote className="h-4 w-4" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                    <span className="ml-1.5">{mode === "note" ? "Save" : "Send"}</span>
                  </Button>
                </div>
                <p
                  className={cn(
                    "text-2xs",
                    issues.length ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  {mode === "note"
                    ? "Shows in the thread and on the lead's Notes tab."
                    : mode === "email"
                      ? [
                          access.claimsOnContact ? "Emailing claims this lead for you." : null,
                          `To ${lead.email}. Replies come back here.`,
                        ]
                          .filter(Boolean)
                          .join(" ")
                      : issues.length
                        ? issues[0].message
                        : [
                            access.claimsOnContact ? "Texting claims this lead for you." : null,
                            firstText
                              ? "First text: no links, numbers or emails, up to 300 characters."
                              : "They've replied, so links are fine.",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                </p>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
