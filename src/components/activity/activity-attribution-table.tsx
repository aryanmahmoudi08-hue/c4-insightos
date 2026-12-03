/* eslint-disable @typescript-eslint/no-explicit-any -- legacy dynamic Supabase rows in this shared module */
import { Link } from "@tanstack/react-router";
import { PlatformIcon } from "@/components/platform-icon";
import { ALL_MEMBERS } from "@/components/team-member-filter";
import { groupBySourcePlatform } from "@/lib/attribution-flow";
import { normalizeSocialPlatform, SOCIAL_PLATFORMS } from "@/lib/social-platform";
import type { ActivityModuleState } from "./use-activity-module";

/** Compact source-platform attribution table and stat row. */
export function ActivityAttributionTable({ p }: { p: ActivityModuleState }) {
  const { member, platformFilter, isDialer, appointmentQuality, callbackFunnel, speedEvents } = p;
  return (
    <>
      {(() => {
        // Compact replacement for the old per-path AttributionPathPanel
        // blocks — same underlying real counts (groupBySourcePlatform over
        // speedEvents, callbackFunnel, appointmentQuality), presented as a
        // small table + stat row instead of large stage/arrow panels. Full
        // model-based attribution now lives on the master Attribution
        // Command Center (deep-linked below with whatever real
        // rep/platform filter is currently active on this page).
        const platformSources = groupBySourcePlatform(speedEvents, (e: any) => e.source_platform);
        const sourceMixRows = platformSources.map((s) => {
          const rowsForPlatform = speedEvents.filter(
            (e: any) => normalizeSocialPlatform(e.source_platform) === s.label,
          );
          return {
            label: s.label,
            conversations: rowsForPlatform.length,
            qualified: rowsForPlatform.filter((e: any) => e.qualified).length,
            booked: rowsForPlatform.filter((e: any) => e.set || e.booked_call).length,
            shows: rowsForPlatform.filter((e: any) => e.showed).length,
            closes: rowsForPlatform.filter((e: any) => e.closed).length,
          };
        });
        const attributionDeepLinkSearch: Record<string, string> = {};
        if (member !== ALL_MEMBERS) {
          if (isDialer) attributionDeepLinkSearch.dialerId = member;
          else attributionDeepLinkSearch.setterId = member;
        }
        if (platformFilter !== "all" && platformFilter !== "__webinar__")
          attributionDeepLinkSearch.platform = platformFilter;

        return (
          <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
            <div className="mb-3 text-3xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              {isDialer ? "Inbound Lead Sources" : "DM Source Mix"}
            </div>
            {sourceMixRows.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="text-3xs uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="p-1.5 text-left">{isDialer ? "Source" : "Platform"}</th>
                      <th className="p-1.5 text-right font-sans tabular-nums">
                        {isDialer ? "Leads" : "Conversations"}
                      </th>
                      <th className="p-1.5 text-right font-sans tabular-nums">Qualified</th>
                      <th className="p-1.5 text-right font-sans tabular-nums">Booked</th>
                      <th className="p-1.5 text-right font-sans tabular-nums">Shows</th>
                      <th className="p-1.5 text-right font-sans tabular-nums">Closes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sourceMixRows.map((r) => (
                      <tr key={r.label} className="border-t border-border/50">
                        <td className="p-1.5 font-medium">
                          <span className="flex items-center gap-1.5">
                            <PlatformIcon
                              platform={r.label as (typeof SOCIAL_PLATFORMS)[number]}
                              className="h-3 w-3"
                            />
                            {r.label}
                          </span>
                        </td>
                        <td className="p-1.5 text-right font-sans tabular-nums">
                          {r.conversations}
                        </td>
                        <td className="p-1.5 text-right font-sans tabular-nums">{r.qualified}</td>
                        <td className="p-1.5 text-right font-sans tabular-nums">{r.booked}</td>
                        <td className="p-1.5 text-right font-sans tabular-nums">{r.shows}</td>
                        <td className="p-1.5 text-right font-sans tabular-nums text-spectrum-hot">
                          {r.closes}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="text-3xs text-muted-foreground">
                No source-level activity in range yet.
              </div>
            )}
            {isDialer && (
              <div className="mt-3 grid grid-cols-3 gap-2 border-t border-border/50 pt-3 sm:grid-cols-6">
                {(
                  [
                    ["Callbacks Requested", String(callbackFunnel.requested)],
                    ["Due Today", String(callbackFunnel.dueToday)],
                    ["Completed Today", String(callbackFunnel.completedToday)],
                    [
                      "Cancel Rate",
                      appointmentQuality.cancellationRate == null
                        ? "—"
                        : `${Math.round(appointmentQuality.cancellationRate)}%`,
                    ],
                    [
                      "No-show Rate",
                      appointmentQuality.noShowRate == null
                        ? "—"
                        : `${Math.round(appointmentQuality.noShowRate)}%`,
                    ],
                    [
                      "No-show Recovery",
                      appointmentQuality.noShowRecoveryRate == null
                        ? "—"
                        : `${Math.round(appointmentQuality.noShowRecoveryRate)}%`,
                    ],
                  ] as const
                ).map(([label, value]) => (
                  <div
                    key={label}
                    className="rounded-lg border border-border/50 bg-background/40 p-2"
                  >
                    <div className="text-3xs uppercase tracking-wider text-muted-foreground">
                      {label}
                    </div>
                    <div className="mt-0.5 font-sans tabular-nums text-sm font-semibold">
                      {value}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <Link
              to="/attribution"
              search={attributionDeepLinkSearch}
              className="mt-3 inline-block text-xs text-primary hover:underline"
            >
              View Full Attribution →
            </Link>
          </div>
        );
      })()}
    </>
  );
}
