/**
 * The lead pop-up the Leads page opens, for pages that only have a lead's id
 * (the Inbox). Loads the same row the Leads table does and shows the same
 * LeadDetail, so a lead looks the same wherever you open it.
 */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LEAD_ROW_SELECT, LeadDetail, toLeadRow } from "@/components/lead-detail";
import { deriveLeadAvailability } from "@/lib/lead-pipeline";

export function LeadPopup({
  orgId,
  leadId,
  onClose,
}: {
  orgId: string;
  /** null = closed. */
  leadId: string | null;
  onClose: () => void;
}) {
  const lead = useQuery({
    queryKey: ["lead-popup", orgId, leadId],
    enabled: !!leadId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("leads")
        .select(LEAD_ROW_SELECT)
        .eq("org_id", orgId)
        .eq("id", leadId!)
        .maybeSingle();
      if (error) throw error;
      return data ? toLeadRow(data) : null;
    },
  });
  const row = lead.data ?? null;

  const extra = useQuery({
    queryKey: ["lead-popup-extra", orgId, leadId, row?.assigned_setter_id ?? null],
    enabled: !!row,
    queryFn: async () => {
      const [setter, callback] = await Promise.all([
        row!.assigned_setter_id
          ? supabase
              .from("profiles")
              .select("display_name")
              .eq("id", row!.assigned_setter_id)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        supabase
          .from("operational_work_items" as never)
          .select("due_at, state")
          .eq("org_id", orgId)
          .eq("entity_type", "dialer_callback")
          .eq("entity_id", row!.id)
          .maybeSingle(),
      ]);
      const cb = callback.data as { due_at: string | null; state: string } | null;
      return {
        setterName: row!.assigned_setter_id
          ? ((setter.data as { display_name: string | null } | null)?.display_name ?? "Unknown")
          : null,
        callbackDueAt: cb && cb.state !== "completed" ? cb.due_at : null,
      };
    },
  });

  const availability = useMemo(
    () =>
      row
        ? deriveLeadAvailability({
            status: row.status,
            callCount: row.callCount,
            lastCallAt: row.lastCallAt,
            callbackDueAt: extra.data?.callbackDueAt ?? null,
            nowISO: new Date().toISOString(),
          })
        : null,
    [row, extra.data?.callbackDueAt],
  );

  return (
    <Dialog open={!!leadId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{row?.full_name || row?.handle || row?.email || "Lead"}</DialogTitle>
        </DialogHeader>
        {lead.isLoading ? (
          <div className="grid place-items-center p-10 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        ) : row ? (
          <LeadDetail
            lead={row}
            setterName={extra.data?.setterName ?? null}
            availability={availability}
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            {lead.error instanceof Error ? lead.error.message : "This lead couldn't be found."}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
