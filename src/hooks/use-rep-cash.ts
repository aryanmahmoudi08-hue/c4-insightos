import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAuth, useCurrentOrg } from "@/hooks/use-auth";
import { useDateRange } from "@/hooks/use-date-range";
import { mockRepRoster } from "@/lib/dev-mock-data";
import { repCashFn } from "@/lib/rep-cash.functions";

export type RepCashReport = Awaited<ReturnType<typeof repCashFn>>;

/** Preview data: shaped like the real report, clearly not anyone's figures. */
function previewReport(): RepCashReport {
  const roster = mockRepRoster();
  const [sam, riley] = roster.filter((r) => r.role === "closer");
  const [jordan, alex] = roster.filter((r) => r.role !== "closer");
  const now = Date.now();
  return {
    verifiedCents: 61_500_00,
    fxIncomplete: false,
    via: {
      closer: { payment: 3, report: 8, calendar: 4, none: 2 },
      setter: { payment: 1, report: 6, link: 2, call: 1, assigned: 1, none: 6 },
    },
    reps: [
      {
        memberId: sam.id,
        name: sam.name,
        role: "closer",
        closerCents: 34_000_00,
        setterCents: 0,
        payments: 9,
      },
      {
        memberId: riley.id,
        name: riley.name,
        role: "closer",
        closerCents: 21_000_00,
        setterCents: 0,
        payments: 6,
      },
      {
        memberId: jordan.id,
        name: jordan.name,
        role: "dm_setter",
        closerCents: 0,
        setterCents: 30_500_00,
        payments: 8,
      },
      {
        memberId: alex.id,
        name: alex.name,
        role: "inbound_dialer",
        closerCents: 0,
        setterCents: 12_000_00,
        payments: 3,
      },
    ],
    closers: [
      {
        memberId: riley.id,
        name: riley.name,
        reportedCents: 29_500_00,
        verifiedCents: 21_000_00,
        gapCents: 8_500_00,
      },
      {
        memberId: sam.id,
        name: sam.name,
        reportedCents: 35_000_00,
        verifiedCents: 34_000_00,
        gapCents: 1_000_00,
      },
    ],
    unassigned: [
      {
        id: "preview-unassigned-1",
        amountCents: 4_000_00,
        collectedAt: new Date(now - 2 * 86400e3).toISOString(),
        processor: "zelle",
        clientName: "Casey Nguyen",
      },
      {
        id: "preview-unassigned-2",
        amountCents: 2_500_00,
        collectedAt: new Date(now - 6 * 86400e3).toISOString(),
        processor: "stripe",
        clientName: null,
      },
    ],
  };
}

/** Verified cash per rep for the page's date range (rep-credit.ts). */
export function useRepCash() {
  const { data: org } = useCurrentOrg();
  const orgId = (org as { org_id?: string } | undefined)?.org_id;
  const { devBypass } = useAuth();
  const { range } = useDateRange();
  const fetchReport = useServerFn(repCashFn);
  return useQuery({
    queryKey: ["rep-cash", orgId, range.from, range.to, devBypass],
    enabled: devBypass || !!orgId,
    queryFn: () =>
      devBypass
        ? Promise.resolve(previewReport())
        : fetchReport({ data: { orgId: orgId!, from: range.from, to: range.to } }),
  });
}
