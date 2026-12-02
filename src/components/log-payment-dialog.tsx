import { useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ProcessorMark } from "@/components/processor-logo";
import {
  PAYMENT_TYPE_KEYS,
  PAYMENT_TYPE_LABELS,
  PROCESSOR_KEYS,
  PROCESSOR_LABELS,
  type PaymentTypeKey,
  type ProcessorKey,
  parseAmountToCents,
} from "@/lib/payments-ledger";
import { logPaymentFn } from "@/lib/manual-payments.functions";
import { submitPaymentFn } from "@/lib/rep-cash.functions";
import { cn } from "@/lib/utils";
import { useRepRoster, type RosterRep } from "@/hooks/use-rep-roster";

const CURRENCIES = ["USD", "CAD", "EUR", "GBP"] as const;
type Currency = (typeof CURRENCIES)[number];

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/**
 * Log a payment that didn't come through a connected processor — a Venmo,
 * Zelle, e-Transfer, wire or crypto transfer. It lands in the ledger, the
 * totals and Discord exactly like a webhook payment.
 */
export function LogPaymentDialog({
  open,
  onOpenChange,
  orgId,
  clients,
  devBypass,
  defaultClientId,
  mode = "log",
  defaultCloserId = "",
  defaultSetterId = "",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orgId: string | undefined;
  clients: { id: string; full_name: string }[];
  devBypass: boolean;
  defaultClientId?: string;
  /** "submit": a rep sends it for approval instead of logging it — it's
   *  received money only, and needs a reference as proof. */
  mode?: "log" | "submit";
  defaultCloserId?: string;
  defaultSetterId?: string;
}) {
  const qc = useQueryClient();
  const logPayment = useServerFn(logPaymentFn);
  const submitPayment = useServerFn(submitPaymentFn);
  const submitting = mode === "submit";
  const roster = useRepRoster(orgId, devBypass);
  const sortedClients = useMemo(
    () => [...clients].sort((a, b) => a.full_name.localeCompare(b.full_name)),
    [clients],
  );

  const [clientId, setClientId] = useState(defaultClientId ?? "");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState<Currency>("USD");
  const [date, setDate] = useState(today());
  const [processor, setProcessor] = useState<ProcessorKey | "">("");
  const [paymentType, setPaymentType] = useState<PaymentTypeKey | "">("");
  const [status, setStatus] = useState<"paid" | "failed">("paid");
  const [failureReason, setFailureReason] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [closerId, setCloserId] = useState(defaultCloserId);
  const [setterId, setSetterId] = useState(defaultSetterId);
  const [tried, setTried] = useState(false);

  const reset = () => {
    setClientId(defaultClientId ?? "");
    setAmount("");
    setCurrency("USD");
    setDate(today());
    setProcessor("");
    setPaymentType("");
    setStatus("paid");
    setFailureReason("");
    setReference("");
    setNote("");
    setCloserId(defaultCloserId);
    setSetterId(defaultSetterId);
    setTried(false);
  };

  const cents = parseAmountToCents(amount);
  const problems = {
    client: !clientId ? "Pick who paid." : null,
    amount: cents == null ? "Enter an amount, like 1250 or 1,250.50." : null,
    processor: !processor ? "Pick how they paid." : null,
    date: !date
      ? "Pick the day it arrived."
      : date > today()
        ? "That date is in the future."
        : null,
    reference:
      submitting && !reference.trim()
        ? "Add the transaction ID or reference, so it can be checked."
        : null,
  };
  const valid = !Object.values(problems).some(Boolean);

  const save = useMutation({
    mutationFn: async () => {
      if (devBypass) return { id: "preview" };
      if (submitting)
        return submitPayment({
          data: {
            orgId: orgId!,
            clientId,
            amountCents: cents!,
            currency,
            collectedOn: date,
            processor: processor as ProcessorKey,
            paymentType: paymentType || null,
            reference: reference.trim(),
            note: note || undefined,
            closerMemberId: closerId || null,
            setterMemberId: setterId || null,
          },
        });
      return logPayment({
        data: {
          orgId: orgId!,
          clientId,
          amountCents: cents!,
          currency,
          collectedOn: date,
          processor: processor as ProcessorKey,
          paymentType: paymentType || null,
          status,
          failureReason: status === "failed" ? failureReason : undefined,
          reference: reference || undefined,
          note: note || undefined,
          closerMemberId: closerId || null,
          setterMemberId: setterId || null,
        },
      });
    },
    onSuccess: () => {
      const who = clients.find((c) => c.id === clientId)?.full_name ?? "the client";
      toast.success(
        devBypass
          ? "Preview only: nothing was saved."
          : submitting
            ? `Sent for approval: ${who}'s payment. It counts once it's approved.`
            : `Logged ${status === "failed" ? "a failed payment" : "a payment"} for ${who}.`,
      );
      for (const key of [
        "payments-ledger",
        "payments-recovery",
        "payment-schedule-items",
        "payment-submissions",
        "rep-cash",
      ])
        qc.invalidateQueries({ queryKey: [key] });
      reset();
      onOpenChange(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const submit = () => {
    setTried(true);
    if (valid && (orgId || devBypass)) save.mutate();
  };

  const err = (msg: string | null) =>
    tried && msg ? <p className="text-2xs text-destructive">{msg}</p> : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setTried(false);
        onOpenChange(o);
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{submitting ? "Submit a payment" : "Log a payment"}</DialogTitle>
          <DialogDescription>
            {submitting
              ? "Took a payment by Venmo, Zelle, e-Transfer, wire or crypto? Send it here with its reference. An admin checks it, and once it's approved it counts toward your verified cash."
              : "For money that didn't come through a connected processor: Venmo, Zelle, e-Transfer, a wire or a crypto wallet. It shows in the ledger, the totals and Discord like any other payment."}
          </DialogDescription>
        </DialogHeader>

        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="lp-client">Client</Label>
            <Select value={clientId} onValueChange={setClientId}>
              <SelectTrigger id="lp-client">
                <SelectValue placeholder="Who paid?" />
              </SelectTrigger>
              <SelectContent>
                {sortedClients.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.full_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {err(problems.client)}
            {!sortedClients.length && (
              <p className="text-2xs text-muted-foreground">
                No clients yet. Add the client first, then log their payment.
              </p>
            )}
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="lp-processor">Paid with</Label>
            <Select value={processor} onValueChange={(v) => setProcessor(v as ProcessorKey)}>
              <SelectTrigger id="lp-processor">
                <SelectValue placeholder="Pick a method" />
              </SelectTrigger>
              <SelectContent>
                {PROCESSOR_KEYS.map((k) => (
                  <SelectItem key={k} value={k}>
                    <span className="inline-flex items-center gap-2">
                      <ProcessorMark processor={k} size={16} />
                      {PROCESSOR_LABELS[k]}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {err(problems.processor)}
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-2">
            <div className="grid gap-1.5">
              <Label htmlFor="lp-amount">Amount</Label>
              <Input
                id="lp-amount"
                inputMode="decimal"
                placeholder="1,250.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="tabular-nums"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="lp-currency">Currency</Label>
              <Select value={currency} onValueChange={(v) => setCurrency(v as Currency)}>
                <SelectTrigger id="lp-currency">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CURRENCIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="col-span-2">
              {err(problems.amount)}
              {currency !== "USD" && (
                <p className="text-2xs text-muted-foreground">
                  Converted to USD at that day's rate, with the original amount kept.
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="grid gap-1.5">
              <Label htmlFor="lp-date">Date received</Label>
              <Input
                id="lp-date"
                type="date"
                max={today()}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
              {err(problems.date)}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="lp-type">Payment type</Label>
              <Select
                value={paymentType || "none"}
                onValueChange={(v) => setPaymentType(v === "none" ? "" : (v as PaymentTypeKey))}
              >
                <SelectTrigger id="lp-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Not set</SelectItem>
                  {PAYMENT_TYPE_KEYS.map((k) => (
                    <SelectItem key={k} value={k}>
                      {PAYMENT_TYPE_LABELS[k]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className={cn("grid gap-1.5", submitting && "hidden")}>
            <Label>Did it go through?</Label>
            <div className="flex rounded-lg border border-border p-0.5" role="radiogroup">
              {(
                [
                  ["paid", "Received"],
                  ["failed", "Failed or bounced"],
                ] as const
              ).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={status === v}
                  onClick={() => setStatus(v)}
                  className={cn(
                    "flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                    status === v
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            {status === "failed" && (
              <Input
                aria-label="Why it failed"
                placeholder="Why it failed (optional), e.g. wire returned"
                value={failureReason}
                onChange={(e) => setFailureReason(e.target.value)}
              />
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <RepSelect
              id="lp-closer"
              label="Closer"
              value={closerId}
              onChange={setCloserId}
              reps={roster.closers}
            />
            <RepSelect
              id="lp-setter"
              label="Setter"
              value={setterId}
              onChange={setSetterId}
              reps={roster.setters}
            />
            {!roster.all.length && (
              <p className="col-span-2 text-2xs text-muted-foreground">
                No closers or setters on the team roster yet. Add them under Team.
              </p>
            )}
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="lp-ref">{submitting ? "Reference" : "Reference (optional)"}</Label>
            <Input
              id="lp-ref"
              placeholder="Transaction ID, wire reference or wallet tx hash"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
            {err(problems.reference)}
            <p className="text-2xs text-muted-foreground">
              {submitting
                ? "What the admin checks the payment against. Also stops it being counted twice."
                : "Stops the same payment being logged twice."}
            </p>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="lp-note">Note (optional)</Label>
            <Textarea
              id="lp-note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending
                ? submitting
                  ? "Sending…"
                  : "Logging…"
                : submitting
                  ? "Submit for approval"
                  : "Log payment"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function RepSelect({
  id,
  label,
  value,
  onChange,
  reps,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  reps: RosterRep[];
}) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value || "none"} onValueChange={(v) => onChange(v === "none" ? "" : v)}>
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">Not set</SelectItem>
          {reps.map((r) => (
            <SelectItem key={r.id} value={r.id}>
              {r.name}
              {r.role === "inbound_dialer" && (
                <span className="ml-1.5 text-2xs text-muted-foreground">dialer</span>
              )}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
