import { PlatformIcon } from "@/components/platform-icon";
import { ChevronDown } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { WebinarFilterBranches } from "@/components/webinar-filter";
import { ALL_WEBINARS_FILTER, webinarFilterLabel } from "@/lib/webinar-filter";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SOCIAL_PLATFORMS, type SocialPlatform } from "@/lib/social-platform";
import { ACQUISITION_SOURCES } from "@/lib/acquisition-source";
import type { DashboardState } from "./use-dashboard";

/** The executive filters bar at the top of the dashboard. */
export function DashboardFilters({ dash }: { dash: DashboardState }) {
  const {
    socialPlatform,
    setSocialPlatform,
    acquisitionSource,
    setAcquisitionSource,
    webinarFilter,
    setWebinarFilter,
    paidWebinars,
    organicWebinars,
    unclassifiedWebinars,
    webinarsById,
  } = dash;
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-card/60 p-3">
      <div className="mr-auto min-w-[12rem]">
        <div className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Executive filters
        </div>
        <div className="mt-1 text-xs text-muted-foreground">
          Filters recalculate only metrics with explicit attribution.
        </div>
      </div>
      <label className="grid gap-1 text-2xs font-medium uppercase tracking-wider text-muted-foreground">
        Social Platform
        <Select
          value={socialPlatform}
          onValueChange={(value) => setSocialPlatform(value as SocialPlatform | "all")}
        >
          <SelectTrigger className="h-8 w-44 text-xs normal-case tracking-normal text-foreground">
            <SelectValue placeholder="All Platforms" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Platforms</SelectItem>
            {SOCIAL_PLATFORMS.map((platform) => (
              <SelectItem key={platform} value={platform}>
                <span className="flex items-center gap-1.5">
                  <PlatformIcon platform={platform} /> {platform}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>
      <label className="grid gap-1 text-2xs font-medium uppercase tracking-wider text-muted-foreground">
        Acquisition Source
        {/* Merges the reusable Webinar hierarchy as a nested branch
                rather than a separate control, matching Team Calendar's
                Acquisition Source dropdown. */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="flex h-8 w-44 items-center justify-between whitespace-nowrap rounded-md border border-input bg-transparent px-3 text-xs normal-case tracking-normal text-foreground shadow-sm ring-offset-background transition-all hover:border-ring/30 focus:outline-none focus:ring-1 focus:ring-ring focus:border-ring"
            >
              <span className="truncate">
                {acquisitionSource === "__webinar__"
                  ? webinarFilterLabel(webinarFilter, webinarsById)
                  : acquisitionSource === "all"
                    ? "All Sources"
                    : acquisitionSource}
              </span>
              <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-52">
            <DropdownMenuItem
              onClick={() => {
                setAcquisitionSource("all");
                setWebinarFilter(ALL_WEBINARS_FILTER);
              }}
            >
              All Sources
            </DropdownMenuItem>
            {ACQUISITION_SOURCES.map((source) => (
              <DropdownMenuItem key={source} onClick={() => setAcquisitionSource(source)}>
                {source}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>Webinar</DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-60">
                <DropdownMenuItem
                  onClick={() => {
                    setAcquisitionSource("__webinar__");
                    setWebinarFilter(ALL_WEBINARS_FILTER);
                  }}
                >
                  All Webinars
                </DropdownMenuItem>
                <WebinarFilterBranches
                  onChange={(next) => {
                    setAcquisitionSource("__webinar__");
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
      </label>
    </div>
  );
}
