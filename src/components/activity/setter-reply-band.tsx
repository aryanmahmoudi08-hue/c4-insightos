import { KpiBand } from "@/components/kpi-band";
import { pctDelta } from "@/lib/trend";
import type { ActivityModuleState } from "./use-activity-module";

/** The DM setter's Reply Performance band. */
export function SetterReplyBand({ p }: { p: ActivityModuleState }) {
  const {
    setSelected,
    isDialer,
    outboundDms,
    replies,
    contacted,
    qualified,
    prevContacted,
    prevQualified,
    prevReplies,
    prevOutboundDms,
    fmtN0,
  } = p;
  return (
    <>
      {!isDialer && (
        <KpiBand
          title="Reply Performance"
          items={[
            {
              key: "replies",
              label: "Replies",
              value: replies == null ? "Unavailable" : fmtN0(replies),
              spectrum: "hot",
              deltaPct:
                replies == null || prevReplies == null ? undefined : pctDelta(replies, prevReplies),
              priorValue: replies == null || prevReplies == null ? undefined : fmtN0(prevReplies),
              empty: replies == null,
              emptyHint: "Requires connected message events.",
              onClick:
                replies == null
                  ? undefined
                  : () => setSelected({ kind: "activity", field: "replies", label: "Replies" }),
            },
            {
              key: "reply-rate",
              label: "Reply Rate",
              value:
                replies == null || !outboundDms
                  ? "Unavailable"
                  : `${((replies / outboundDms) * 100).toFixed(1)}%`,
              spectrum: "hot",
              deltaPct:
                replies == null || !outboundDms || prevReplies == null || !prevOutboundDms
                  ? undefined
                  : pctDelta((replies / outboundDms) * 100, (prevReplies / prevOutboundDms) * 100),
              empty: replies == null || !outboundDms,
              emptyHint: "Log Outbound DMs Sent and Replies to see reply rate.",
              onClick:
                replies == null
                  ? undefined
                  : () => setSelected({ kind: "activity", field: "replies", label: "Reply Rate" }),
            },
            {
              key: "qualified-convo-rate",
              label: "Qualified Convo Rate",
              value: contacted ? `${((qualified / contacted) * 100).toFixed(1)}%` : "Unavailable",
              spectrum: "mid",
              deltaPct:
                contacted && prevContacted
                  ? pctDelta((qualified / contacted) * 100, (prevQualified / prevContacted) * 100)
                  : undefined,
              empty: !contacted,
              emptyHint: "Log Leads Contacted and Qualified Conversations to see this rate.",
              onClick: () =>
                setSelected({
                  kind: "activity",
                  field: "qualified_convos",
                  label: "Qualified Conversations",
                }),
            },
          ]}
        />
      )}
    </>
  );
}
