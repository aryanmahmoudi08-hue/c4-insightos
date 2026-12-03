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
import { TeamMemberPicker } from "@/components/team-member-picker";
import {
  STATUS_OPTIONS,
  DISPOSITION_OPTIONS,
  OBJECTION_STAGE_OPTIONS,
  OBJECTION_CATEGORY_OPTIONS,
  SELF_BOOKED,
} from "./closer-shared";
import type { CloserPageState } from "./use-closer-page";

/** The "Log call" button and the closer's call report form. */
export function LogCallDialog({ p }: { p: CloserPageState }) {
  const { rosterForm, canLogCall, open, setOpen, leadList, create } = p;
  return (
    <Dialog open={open && canLogCall} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          size="sm"
          disabled={!canLogCall}
          title={canLogCall ? undefined : "You don't have edit access to this page."}
        >
          <Plus className="h-4 w-4" />
          Log call
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Log a sales call</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate(new FormData(e.currentTarget));
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Closer name</Label>
              <TeamMemberPicker role="closer" name="closer_name" required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="set_by">Who set this call?</Label>
              <Select name="set_by" required>
                <SelectTrigger id="set_by">
                  <SelectValue placeholder="Pick the setter or dialer" />
                </SelectTrigger>
                <SelectContent>
                  {rosterForm.setters.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {r.name} · {r.role === "inbound_dialer" ? "Dialer" : "DM setter"}
                    </SelectItem>
                  ))}
                  <SelectItem value={SELF_BOOKED}>Nobody, they booked themselves</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Date of call</Label>
              <Input
                name="date_of_call"
                type="datetime-local"
                defaultValue={new Date().toISOString().slice(0, 16)}
                required
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Lead (optional)</Label>
              <Select
                name="lead_id"
                onValueChange={(v) => {
                  const l = (leadList ?? []).find((x) => x.id === v);
                  const el = document.querySelector<HTMLInputElement>('input[name="lead_email"]');
                  if (el && l?.email) el.value = l.email;
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Pick lead" />
                </SelectTrigger>
                <SelectContent>
                  {(leadList ?? []).map((l) => (
                    <SelectItem key={l.id} value={l.id}>
                      {l.full_name || l.handle || l.id.slice(0, 6)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Lead email</Label>
              <Input name="lead_email" type="email" required />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Lead status</Label>
            <Select name="status" defaultValue="closed">
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STATUS_OPTIONS.map((s) => (
                  <SelectItem key={s.value} value={s.value}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Disposition</Label>
            <Select name="disposition">
              <SelectTrigger>
                <SelectValue placeholder="Why did the call end this way?" />
              </SelectTrigger>
              <SelectContent>
                {DISPOSITION_OPTIONS.map((d) => (
                  <SelectItem key={d.value} value={d.value}>
                    {d.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <label className="flex items-center gap-2">
              <input type="checkbox" name="showed" defaultChecked /> Showed
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="offer_made" defaultChecked /> Offer made (True)
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="cancelled" /> Cancelled (not just no-show)
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="recovered_no_show" /> Recovers a prior no-show for this
              lead
            </label>
            {/* Remediation (metric-dictionary audit, SALE-0394): calls.payment_plan
                      is a real column but nothing in this form ever wrote to it —
                      explicit checkbox, not inferred from deposit/installment amounts. */}
            <label className="flex items-center gap-2">
              <input type="checkbox" name="payment_plan" /> Payment plan (not paid in full)
            </label>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label>Cash collected $</Label>
              <Input name="cash_collected" type="number" step="0.01" defaultValue={0} required />
            </div>
            <div className="space-y-1.5">
              <Label>Deposit $</Label>
              <Input name="deposit" type="number" step="0.01" defaultValue={0} />
            </div>
            <div className="space-y-1.5">
              <Label>Total revenue $</Label>
              <Input name="total_revenue" type="number" step="0.01" defaultValue={0} required />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Time-to-close (min on call)</Label>
              <Input name="ttc_min" type="number" step="1" placeholder="e.g. 45" />
            </div>
            <div className="space-y-1.5">
              <Label>Key moment</Label>
              <Input name="key_moment" placeholder="What unlocked the close?" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Call length (min)</Label>
              <Input name="duration_min" type="number" step="1" placeholder="e.g. 52" />
            </div>
            <div className="space-y-1.5">
              <Label>Rep talk time (min)</Label>
              <Input name="talk_min" type="number" step="1" placeholder="e.g. 31" />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Objections (comma-separated)</Label>
            <Textarea
              name="objections"
              rows={2}
              placeholder="price, timing, spouse, need to think…"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Where in the call</Label>
              <Select name="objection_stage">
                <SelectTrigger>
                  <SelectValue placeholder="Call stage" />
                </SelectTrigger>
                <SelectContent>
                  {OBJECTION_STAGE_OPTIONS.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Objection category</Label>
              <Select name="objection_category">
                <SelectTrigger>
                  <SelectValue placeholder="Category" />
                </SelectTrigger>
                <SelectContent>
                  {OBJECTION_CATEGORY_OPTIONS.map((c) => (
                    <SelectItem key={c.value} value={c.value}>
                      {c.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Call recording URL</Label>
            <Input name="recording_url" type="url" placeholder="https://" required />
          </div>
          <div className="space-y-1.5">
            <Label>Call summary</Label>
            <Textarea name="summary" rows={3} required />
          </div>
          <Button type="submit" className="w-full" disabled={create.isPending}>
            {create.isPending ? "…" : "Log call"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
