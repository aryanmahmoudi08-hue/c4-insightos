import { createFileRoute } from "@tanstack/react-router";
import { TopBar } from "@/components/app-sidebar";
import { PhoneCall, ChevronDown, Video } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TeamMemberFilter, ALL_MEMBERS } from "@/components/team-member-filter";
import { PageHero } from "@/components/page-hero";
import { SOCIAL_PLATFORMS } from "@/lib/social-platform";
import { WebinarFilterBranches } from "@/components/webinar-filter";
import { ALL_WEBINARS_FILTER, webinarFilterLabel } from "@/lib/webinar-filter";
import { PlatformIcon } from "@/components/platform-icon";
import { KpiTargetCard } from "@/components/kpi-target-card";
import { pct } from "@/components/closer/closer-shared";
import { useCloserPage } from "@/components/closer/use-closer-page";
import { LogCallDialog } from "@/components/closer/log-call-dialog";
import { CloserInstruments } from "@/components/closer/closer-instruments";
import { CloserDeepDiveTabs } from "@/components/closer/closer-deep-dive-tabs";
import { CloserInputLog } from "@/components/closer/closer-input-log";

export const Route = createFileRoute("/_authenticated/closer")({ component: Closer });

function Closer() {
  const p = useCloserPage();
  const {
    member,
    setMember,
    platformFilter,
    setPlatformFilter,
    webinarFilter,
    setWebinarFilter,
    paidWebinars,
    organicWebinars,
    unclassifiedWebinars,
    webinarsById,
    memberTargetCards,
    showed,
    closes,
    scorecard,
  } = p;

  return (
    <>
      <TopBar
        title="Closer Dashboard"
        subtitle="Calls, offers, deposits, cash collected — per-call tracking"
        showDateRange
        hero={false}
      />
      <div className="p-4 md:p-6 space-y-4">
        <PageHero
          icon={<PhoneCall className="h-5 w-5" />}
          eyebrow="Rep Efficiency"
          title="Closer Dashboard"
          subtitle="Calls, offers, deposits, cash collected — per-call tracking."
          status={[
            { label: `${scorecard.length} active closers`, tone: "default" },
            {
              label: `${pct(closes, showed)} close rate`,
              tone: showed === 0 ? "default" : closes / showed >= 0.3 ? "success" : "warning",
            },
          ]}
        />

        {/* Leaderboard + activity heatmap + scorecard live in "E · Pipeline &
            team visibility" below, alongside pipeline/outcome and follow-up
            data — no longer stranded above the closer's own primary
            performance metrics. */}

        {member !== ALL_MEMBERS && (
          <div className="space-y-2">
            <div className="flex items-center gap-2.5 text-2xs font-bold uppercase tracking-[0.14em] text-foreground before:h-3.5 before:w-[3px] before:shrink-0 before:rounded-full before:bg-accent before:content-[''] after:h-px after:min-w-4 after:flex-1 after:bg-border after:content-['']">
              {member} · Targets
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {memberTargetCards.map((c) => (
                <KpiTargetCard
                  key={c.key}
                  label={c.label}
                  progress={c.progress}
                  onClick={() =>
                    document
                      .getElementById("closer-input-log")
                      ?.scrollIntoView({ behavior: "smooth", block: "start" })
                  }
                />
              ))}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3 flex-wrap">
            <TeamMemberFilter role="closer" value={member} onChange={setMember} />
            {/* Platform — merges the reusable Webinar hierarchy as a nested
                branch rather than a separate control, since a webinar isn't
                a flat platform name the way Instagram/TikTok/etc. are. */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="flex h-9 w-[190px] items-center justify-between whitespace-nowrap rounded-md border border-input bg-transparent px-3 text-sm shadow-sm ring-offset-background transition-all hover:border-ring/30 focus:outline-none focus:ring-1 focus:ring-ring focus:border-ring"
                >
                  <span className="flex min-w-0 items-center gap-1.5 truncate">
                    {platformFilter === "__webinar__" ? (
                      <>
                        <Video className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        {webinarFilterLabel(webinarFilter, webinarsById)}
                      </>
                    ) : platformFilter === "all" ? (
                      "Platform: All"
                    ) : (
                      <>
                        <PlatformIcon
                          platform={platformFilter as (typeof SOCIAL_PLATFORMS)[number]}
                        />
                        {platformFilter}
                      </>
                    )}
                  </span>
                  <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-[220px]">
                <DropdownMenuItem
                  onClick={() => {
                    setPlatformFilter("all");
                    setWebinarFilter(ALL_WEBINARS_FILTER);
                  }}
                >
                  Platform: All
                </DropdownMenuItem>
                {SOCIAL_PLATFORMS.map((platform) => (
                  <DropdownMenuItem key={platform} onClick={() => setPlatformFilter(platform)}>
                    <span className="flex items-center gap-1.5">
                      <PlatformIcon platform={platform} /> {platform}
                    </span>
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>Webinar</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-[240px]">
                    <DropdownMenuItem
                      onClick={() => {
                        setPlatformFilter("__webinar__");
                        setWebinarFilter(ALL_WEBINARS_FILTER);
                      }}
                    >
                      All Webinars
                    </DropdownMenuItem>
                    <WebinarFilterBranches
                      onChange={(next) => {
                        setPlatformFilter("__webinar__");
                        setWebinarFilter(next);
                      }}
                      paidWebinars={paidWebinars}
                      organicWebinars={organicWebinars}
                      unclassifiedWebinars={unclassifiedWebinars}
                    />
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <LogCallDialog p={p} />
        </div>

        {/* Composed instruments, not atomized tiles. Every rate ("show rate",
            "close rate", "offer→close rate"...) is the conv% between two
            adjacent funnel stages, not a separate box. Click a stage or Cash
            Collected to see what produced it, what's capping it, and what's
            working. Deposits/downsells — no predecessor stage of their own —
            stay as plain captions rather than a fabricated click target. */}
        <CloserInstruments p={p} />

        <CloserDeepDiveTabs p={p} />

        {/* Closer Input Log */}
        <div id="closer-input-log" />
        <CloserInputLog p={p} />
      </div>
    </>
  );
}
