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
import { Textarea } from "@/components/ui/textarea";
import { PlatformIcon } from "@/components/platform-icon";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Plus, ChevronDown, Video } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TeamMemberPicker } from "@/components/team-member-picker";
import { TeamMemberFilter } from "@/components/team-member-filter";
import { SOCIAL_PLATFORMS } from "@/lib/social-platform";
import { WebinarFilterBranches } from "@/components/webinar-filter";
import { ALL_WEBINARS_FILTER, webinarFilterLabel } from "@/lib/webinar-filter";
import { localISODate } from "@/lib/date-range";
import { LEAD_SOURCES } from "./activity-shared";
import type { ActivityModuleState } from "./use-activity-module";

/** Rep and platform filters, plus the "Log day" button and its form. */
export function ActivityToolbar({ p }: { p: ActivityModuleState }) {
  const {
    role,
    canLogDay,
    open,
    setOpen,
    member,
    setMember,
    platformFilter,
    setPlatformFilter,
    sourceFilter,
    setSourceFilter,
    webinarFilter,
    setWebinarFilter,
    paidWebinars,
    organicWebinars,
    unclassifiedWebinars,
    webinarsById,
    isDialer,
    create,
  } = p;
  return (
    <div className="flex items-center justify-between gap-3 flex-wrap">
      <div className="flex items-center gap-3 flex-wrap">
        <TeamMemberFilter role={role} value={member} onChange={setMember} />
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
                    <PlatformIcon platform={platformFilter as (typeof SOCIAL_PLATFORMS)[number]} />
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
        {/* Priority 7 — this filters the rep's own logged `lead_source`
                (a capture-mechanism value like "Instagram Spiderweb"/
                "Keyword"/"Inbound"), a lower-level dimension than the
                standardized Acquisition Source taxonomy — labeled "Lead
                Capture" so it's never mistaken for that. */}
        <Select value={sourceFilter} onValueChange={setSourceFilter}>
          <SelectTrigger className="w-[190px]">
            <SelectValue placeholder="Lead Capture: All" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Lead Capture: All</SelectItem>
            {LEAD_SOURCES.map((source) => (
              <SelectItem key={source} value={source}>
                Lead Capture: {source}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {platformFilter === "__webinar__" && webinarFilter.kind !== "all" && (
        <div className="w-full text-2xs text-muted-foreground">
          {isDialer
            ? "Webinar filtering applies to Speed to Lead below — the rep-activity log is logged per rep/day and has no per-lead webinar link."
            : "This rep-activity log is logged per rep/day, not per lead — it has no per-webinar link to filter by."}
        </div>
      )}
      <Dialog open={open && canLogDay} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button
            size="sm"
            disabled={!canLogDay}
            title={canLogDay ? undefined : "You don't have edit access to this page."}
          >
            <Plus className="h-4 w-4" />
            Log day
          </Button>
        </DialogTrigger>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{isDialer ? "Inbound Dialer" : "DM Setter"} — daily log</DialogTitle>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate(new FormData(e.currentTarget));
            }}
          >
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5 col-span-2">
                <Label>Name</Label>
                <TeamMemberPicker role={role} name="team_member_name" required />
              </div>
              <div className="space-y-1.5">
                <Label>Date</Label>
                <Input
                  name="activity_date"
                  type="date"
                  defaultValue={localISODate(new Date())}
                  required
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Lead source</Label>
              <Select name="lead_source">
                <SelectTrigger>
                  <SelectValue placeholder="Where did most leads come from?" />
                </SelectTrigger>
                <SelectContent>
                  {LEAD_SOURCES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {isDialer ? (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Dials</Label>
                  <Input name="dials" type="number" min={0} defaultValue={0} required />
                </div>
                <div className="space-y-1.5">
                  <Label>Connections</Label>
                  <Input name="connections" type="number" min={0} defaultValue={0} required />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Leads contacted</Label>
                  <Input name="leads_contacted" type="number" min={0} defaultValue={0} required />
                </div>
                <div className="space-y-1.5">
                  <Label>Links sent</Label>
                  <Input name="links_sent" type="number" min={0} defaultValue={0} />
                </div>
              </div>
            )}
            {!isDialer && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="space-y-1.5">
                  <Label>Inbound DMs sent</Label>
                  <Input name="inbound_dms_sent" type="number" min={0} defaultValue={0} />
                </div>
                <div className="space-y-1.5">
                  <Label>Outbound DMs sent</Label>
                  <Input name="outbound_dms_sent" type="number" min={0} defaultValue={0} />
                </div>
                <div className="space-y-1.5">
                  <Label>Replies</Label>
                  <Input name="replies" type="number" min={0} defaultValue={0} />
                </div>
                <div className="space-y-1.5">
                  <Label>Follow-ups sent</Label>
                  <Input name="followups_sent" type="number" min={0} defaultValue={0} />
                </div>
                <div className="space-y-1.5">
                  <Label>Links clicked</Label>
                  <Input name="links_clicked" type="number" min={0} defaultValue={0} />
                </div>
                <div className="space-y-1.5">
                  <Label>Post-booking page visits</Label>
                  <Input name="post_booking_page_visits" type="number" min={0} defaultValue={0} />
                </div>
                <div className="space-y-1.5">
                  <Label>Pre-call video watches</Label>
                  <Input name="pre_call_video_watches" type="number" min={0} defaultValue={0} />
                </div>
              </div>
            )}
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label>Qualified convos</Label>
                <Input name="qualified_convos" type="number" min={0} defaultValue={0} required />
              </div>
              <div className="space-y-1.5">
                <Label>Sets</Label>
                <Input name="sets" type="number" min={0} defaultValue={0} required />
              </div>
              <div className="space-y-1.5">
                <Label>Calls on calendar</Label>
                <Input name="calls_on_calendar" type="number" min={0} defaultValue={0} required />
              </div>
              <div className="space-y-1.5">
                <Label>Live calls (showed)</Label>
                <Input name="live_calls" type="number" min={0} defaultValue={0} required />
              </div>
              <div className="space-y-1.5">
                <Label>Closes</Label>
                <Input name="closes" type="number" min={0} defaultValue={0} required />
              </div>
              <div className="space-y-1.5">
                <Label>Downsells</Label>
                <Input name="downsells" type="number" min={0} defaultValue={0} required />
              </div>
              <div className="space-y-1.5">
                <Label>Cash collected $</Label>
                <Input
                  name="cash_collected"
                  type="number"
                  step="0.01"
                  min={0}
                  defaultValue={0}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label>Total revenue $</Label>
                <Input
                  name="total_revenue"
                  type="number"
                  step="0.01"
                  min={0}
                  defaultValue={0}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label>Rate today (1–10)</Label>
                <Input name="rate_today" type="number" min={1} max={10} required />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Objections (comma-separated)</Label>
              <Textarea name="objections" rows={2} placeholder="price, timing, spouse…" required />
            </div>
            <div className="space-y-1.5">
              <Label>Notes</Label>
              <Textarea name="notes" rows={3} required />
            </div>
            <Button type="submit" className="w-full" disabled={create.isPending}>
              {create.isPending ? "…" : "Save day"}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
