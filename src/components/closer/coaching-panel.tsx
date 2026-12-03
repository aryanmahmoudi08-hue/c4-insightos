import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useState, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { TeamMemberPicker } from "@/components/team-member-picker";
import type { DateRange } from "@/components/date-range-picker";
import { GAP_CATEGORY_OPTIONS } from "./closer-shared";

/** Sales activity coaching (spec section 5) — real coaching-review records
 * tied to a rep/call, plus recurring-gap counts aggregated honestly from the
 * gap_category the reviewer actually picked (never inferred from free text). */
export function CoachingPanel({ orgId, range }: { orgId: string | undefined; range: DateRange }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);

  const { data: reviews = [] } = useQuery({
    queryKey: ["coaching-reviews", orgId, range.from, range.to],
    enabled: !!orgId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("call_coaching_reviews")
        .select(
          "id, call_id, rep_name, reviewer_name, what_learned, what_went_wrong, behavior_change, gap_category, created_at",
        )
        .eq("org_id", orgId!)
        .gte("created_at", `${range.from}T00:00:00`)
        .lte("created_at", `${range.to}T23:59:59`)
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      return data ?? [];
    },
  });

  // Recent calls to review against — optional linkage only (spec section 7:
  // "connect the selected objection(s) to the call-review/coaching record
  // when the underlying data supports it"). call_coaching_reviews.call_id
  // has existed since the table was created but nothing wrote it, so this
  // is what makes that connection real going forward without touching any
  // existing review's data.
  const { data: reviewableCalls = [] } = useQuery({
    queryKey: ["coaching-reviewable-calls", orgId, range.from, range.to],
    enabled: !!orgId && open,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("calls")
        .select("id, closer_name, lead_email, scheduled_for")
        .eq("org_id", orgId!)
        .gte("scheduled_for", `${range.from}T00:00:00`)
        .lte("scheduled_for", `${range.to}T23:59:59`)
        .order("scheduled_for", { ascending: false })
        .limit(100);
      if (error) throw error;
      return data ?? [];
    },
  });

  // Objections for whichever reviewed calls actually have one logged —
  // batched by the distinct call_ids already on these reviews, not a
  // per-row query. Reviews with no call_id (the vast majority today, since
  // linking is brand new) simply show nothing here, same as before.
  const reviewedCallIds = useMemo(
    () => Array.from(new Set(reviews.map((r) => r.call_id).filter((id): id is string => !!id))),
    [reviews],
  );
  const { data: reviewedCallObjections = [] } = useQuery({
    queryKey: ["coaching-review-objections", orgId, reviewedCallIds.join(",")],
    enabled: !!orgId && reviewedCallIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("call_objections")
        .select("call_id, objection, category")
        .in("call_id", reviewedCallIds);
      if (error) throw error;
      return data ?? [];
    },
  });
  const objectionsByCallId = useMemo(() => {
    const m = new Map<string, { objection: string; category: string | null }[]>();
    for (const o of reviewedCallObjections) {
      if (!o.call_id) continue;
      const arr = m.get(o.call_id) ?? [];
      arr.push({ objection: o.objection, category: o.category });
      m.set(o.call_id, arr);
    }
    return m;
  }, [reviewedCallObjections]);

  const recurringGaps = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of reviews) {
      if (!r.gap_category) continue;
      counts.set(r.gap_category, (counts.get(r.gap_category) ?? 0) + 1);
    }
    return GAP_CATEGORY_OPTIONS.map((g) => ({ ...g, count: counts.get(g.value) ?? 0 }))
      .filter((g) => g.count > 0)
      .sort((a, b) => b.count - a.count);
  }, [reviews]);

  const create = useMutation({
    mutationFn: async (f: FormData) => {
      const { error } = await supabase.from("call_coaching_reviews").insert({
        org_id: orgId!,
        call_id: String(f.get("call_id") || "") || null,
        rep_name: String(f.get("rep_name") || ""),
        reviewer_name: String(f.get("reviewer_name") || "") || null,
        what_learned: String(f.get("what_learned") || "") || null,
        what_went_wrong: String(f.get("what_went_wrong") || "") || null,
        behavior_change: String(f.get("behavior_change") || ""),
        gap_category: (f.get("gap_category") as string) || null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Coaching review logged");
      qc.invalidateQueries({ queryKey: ["coaching-reviews", orgId] });
      qc.invalidateQueries({ queryKey: ["coaching-review-count", orgId] });
      setOpen(false);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });

  return (
    <div className="rounded-xl border border-border bg-card p-4 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold">Coaching reviews</div>
          <div className="mt-1 text-xs text-muted-foreground">
            One record per reviewed call — what the rep learned, what to fix, the specific behavior
            change
          </div>
        </div>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button size="sm" variant="outline">
              <Plus className="h-3.5 w-3.5" /> Log review
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>Log a coaching review</DialogTitle>
            </DialogHeader>
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                create.mutate(new FormData(e.currentTarget));
              }}
            >
              <div className="space-y-1.5">
                <Label>Call reviewed (optional)</Label>
                <Select name="call_id">
                  <SelectTrigger>
                    <SelectValue placeholder="Link this review to a specific call" />
                  </SelectTrigger>
                  <SelectContent>
                    {reviewableCalls.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {(c.lead_email ?? "Unknown lead") +
                          (c.scheduled_for
                            ? ` · ${new Date(c.scheduled_for).toLocaleDateString()}`
                            : "")}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-2xs text-muted-foreground">
                  Optional — link a call to show its objection(s) and outcome alongside this review.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Rep</Label>
                  <TeamMemberPicker role="closer" name="rep_name" required />
                </div>
                <div className="space-y-1.5">
                  <Label>Reviewer (optional)</Label>
                  <Input name="reviewer_name" placeholder="Who reviewed this call" />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Recurring gap category</Label>
                <Select name="gap_category">
                  <SelectTrigger>
                    <SelectValue placeholder="What kind of gap is this?" />
                  </SelectTrigger>
                  <SelectContent>
                    {GAP_CATEGORY_OPTIONS.map((g) => (
                      <SelectItem key={g.value} value={g.value}>
                        {g.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>What the rep learned</Label>
                <Textarea name="what_learned" rows={2} />
              </div>
              <div className="space-y-1.5">
                <Label>What went wrong / could improve</Label>
                <Textarea name="what_went_wrong" rows={2} />
              </div>
              <div className="space-y-1.5">
                <Label>Specific behavior they'll change going forward</Label>
                <Textarea name="behavior_change" rows={2} required />
              </div>
              <Button type="submit" className="w-full" disabled={create.isPending}>
                {create.isPending ? "…" : "Log review"}
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      </div>
      {recurringGaps.length > 0 && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {recurringGaps.map((g) => (
            <div key={g.value} className="rounded-lg border border-border/70 bg-background/40 p-3">
              <div className="text-3xs uppercase tracking-wider text-muted-foreground">
                {g.label}
              </div>
              <div className="mt-1 font-sans tabular-nums text-xl font-semibold">{g.count}</div>
              <div className="mt-1 text-3xs text-muted-foreground">recurring gap · this range</div>
            </div>
          ))}
        </div>
      )}
      {reviews.length ? (
        <div className="divide-y divide-border/60">
          {reviews.slice(0, 10).map((r) => (
            <div key={r.id} className="py-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{r.rep_name}</span>
                <span className="text-3xs text-muted-foreground">
                  {new Date(r.created_at).toLocaleDateString()}
                  {r.reviewer_name ? ` · reviewed by ${r.reviewer_name}` : ""}
                </span>
              </div>
              {r.gap_category && (
                <span className="mt-1 inline-block rounded bg-muted px-1.5 py-0.5 text-3xs text-muted-foreground">
                  {GAP_CATEGORY_OPTIONS.find((g) => g.value === r.gap_category)?.label ??
                    r.gap_category}
                </span>
              )}
              {r.call_id && (objectionsByCallId.get(r.call_id)?.length ?? 0) > 0 && (
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  <span className="text-3xs text-muted-foreground">Objection(s):</span>
                  {objectionsByCallId.get(r.call_id)!.map((o, i) => (
                    <span
                      key={i}
                      className="rounded bg-spectrum-hot/10 px-1.5 py-0.5 text-3xs text-spectrum-hot"
                    >
                      {o.objection}
                    </span>
                  ))}
                </div>
              )}
              {r.what_learned && (
                <p className="mt-1 text-muted-foreground">
                  <span className="font-medium text-foreground">Learned:</span> {r.what_learned}
                </p>
              )}
              <p className="mt-1 text-muted-foreground">
                <span className="font-medium text-foreground">Will change:</span>{" "}
                {r.behavior_change}
              </p>
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
          No coaching reviews logged in this range.
        </div>
      )}
    </div>
  );
}
