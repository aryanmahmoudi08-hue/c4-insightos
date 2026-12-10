/**
 * The Content Command Center's numbers: every channel the workspace uses
 * (Instagram, TikTok, YouTube, LinkedIn organic; Meta Ads paid) plus the
 * leads, calls and cash each one brought in.
 *
 * - Dates follow the app's top-bar range (Today, Yesterday, 7d, 30d, MTD,
 *   All time, custom), compared with the same number of days before it.
 * - Channels follow the workspace's pick (Integrations → Content channels);
 *   a channel it doesn't use isn't drawn at all.
 * - Mock data mode (and dev bypass) runs the same loaders on sample data in
 *   the browser, swapping social AND sales together so a made-up figure never
 *   sits next to a real one. Nothing is read from the database then.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth, useCurrentOrg } from "@/hooks/use-auth";
import { useDateRange } from "@/hooks/use-date-range";
import { useDemoMode } from "@/hooks/use-demo-mode";
import {
  getContentChannelFn,
  getContentDashSetupFn,
  getContentSalesFn,
  setContentChannelsFn,
} from "@/lib/content-dash.functions";
import { CHANNELS, CHANNEL_BY_ID, CHANNEL_IDS } from "@/lib/content-dash/channels";
import { formatShortDate } from "@/lib/content-dash/format";
import { windowsFor } from "@/lib/content-dash/metrics";
import { getReport, notConnectedReport } from "@/lib/content-dash/platforms";
import { sampleQueryFn } from "@/lib/content-dash/sample/fakeWindsor";
import { sampleCashReport } from "@/lib/content-dash/sample/cash";
import type { CashReport, PlatformId, PlatformReport } from "@/lib/content-dash/types";
import { ChannelPicker } from "./channel-picker";
import ChannelSection from "./ui/ChannelSection";
import ChannelLogo from "./ui/ChannelLogo";
import { HasPriorPeriod } from "./ui/prior-period";
import Overview from "./sections/Overview";
import CashSection from "./sections/CashSection";
import InstagramSection from "./sections/InstagramSection";
import TikTokSection from "./sections/TikTokSection";
import YouTubeSection from "./sections/YouTubeSection";
import LinkedInSection from "./sections/LinkedInSection";
import MetaSection from "./sections/MetaSection";

function renderSection(report: PlatformReport, cash: CashReport | undefined) {
  switch (report.platform) {
    case "instagram":
      return <InstagramSection report={report} />;
    case "tiktok":
      return <TikTokSection report={report} />;
    case "youtube":
      return <YouTubeSection report={report} />;
    case "linkedin":
      return <LinkedInSection report={report} />;
    case "meta":
      return <MetaSection report={report} cash={cash} />;
  }
}

const errText = (e: unknown) => (e instanceof Error ? e.message : e ? String(e) : null);

/** `section`: the id to scroll to once it's on the page (sidebar / command-palette deep links). */
export function ContentBoard({ section }: { section?: string } = {}) {
  const qc = useQueryClient();
  const { range } = useDateRange();
  const { devBypass } = useAuth();
  const { demoMode } = useDemoMode();
  const { data: org } = useCurrentOrg();
  const orgId = org?.org_id ?? null;
  const demo = demoMode || devBypass;

  const getSetup = useServerFn(getContentDashSetupFn);
  const getChannel = useServerFn(getContentChannelFn);
  const getSales = useServerFn(getContentSalesFn);
  const saveChannels = useServerFn(setContentChannelsFn);

  const w = useMemo(() => windowsFor(range.from, range.to), [range.from, range.to]);
  // Set when Refresh is clicked; loads started within a few seconds skip the 15-minute cache.
  const refreshClickedAt = useRef(0);
  const [refreshTick, setRefreshTick] = useState(0);
  const forceFresh = () => Date.now() - refreshClickedAt.current < 5000;

  const setupKey = ["content-dash-setup", orgId];
  const setup = useQuery({
    queryKey: setupKey,
    enabled: !devBypass && !!orgId,
    queryFn: () => getSetup(),
  });

  const channelIds: PlatformId[] = devBypass ? [...CHANNEL_IDS] : (setup.data?.shownChannels ?? []);
  const channels = channelIds.map((id) => CHANNEL_BY_ID[id]);
  const ready = devBypass || !!setup.data;

  const channelQueries = useQueries({
    queries: channelIds.map((platform) => ({
      queryKey: [
        "content-dash-channel",
        orgId,
        platform,
        w.currentFrom,
        w.currentTo,
        demo,
        refreshTick,
      ],
      enabled: ready,
      staleTime: 5 * 60_000,
      retry: 1,
      queryFn: async (): Promise<{ report: PlatformReport; windsorMissing: boolean }> => {
        if (demo)
          return {
            report: await getReport(platform, w, sampleQueryFn, { sample: true, refresh: false }),
            windsorMissing: false,
          };
        const r = await getChannel({
          data: { platform, from: w.currentFrom, to: w.currentTo, refresh: forceFresh() },
        });
        return r.state === "ok"
          ? { report: r.report, windsorMissing: false }
          : { report: notConnectedReport(platform), windsorMissing: true };
      },
    })),
  });

  const sales = useQuery({
    queryKey: ["content-dash-sales", orgId, w.currentFrom, w.currentTo, demo, refreshTick],
    enabled: ready,
    staleTime: 2 * 60_000,
    queryFn: async (): Promise<CashReport> =>
      demo ? sampleCashReport(w) : getSales({ data: { from: w.currentFrom, to: w.currentTo } }),
  });

  const reports: Partial<Record<PlatformId, PlatformReport>> = {};
  const errors: Partial<Record<PlatformId, string>> = {};
  let windsorMissing = false;
  channelIds.forEach((id, i) => {
    const q = channelQueries[i];
    if (q?.data) {
      reports[id] = q.data.report;
      if (q.data.windsorMissing) windsorMissing = true;
    } else if (q?.error) errors[id] = errText(q.error) ?? "Couldn't load";
  });
  const loading = !ready || channelQueries.some((q) => q.isFetching) || sales.isFetching;

  const span =
    w.days === 1
      ? formatShortDate(w.currentFrom)
      : `${formatShortDate(w.currentFrom)} – ${formatShortDate(w.currentTo)}`;
  const timeframe = w.hasPrevious
    ? `${range.label} · ${span} · vs the ${w.days === 1 ? "day" : `${w.days} days`} before`
    : `${range.label} · no earlier period to compare`;

  const refresh = () => {
    refreshClickedAt.current = Date.now();
    setRefreshTick((t) => t + 1);
  };

  // Deep link: wait until every section has its data (sections above the
  // target grow as they fill in), then scroll to it once per link. A long
  // jump goes straight there; a short one glides.
  const scrolledTo = useRef<string | null>(null);
  useEffect(() => {
    if (!section || loading || scrolledTo.current === section) return;
    const el = document.getElementById(section);
    if (!el) return;
    scrolledTo.current = section;
    requestAnimationFrame(() => {
      const far = Math.abs(el.getBoundingClientRect().top) > window.innerHeight * 3;
      el.scrollIntoView({ behavior: far ? "auto" : "smooth", block: "start" });
    });
  });
  useEffect(() => {
    if (!section) scrolledTo.current = null;
  }, [section]);

  if (!devBypass && setup.isError)
    return (
      <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
        Couldn&apos;t load the content dashboard: {errText(setup.error)}
      </div>
    );
  if (!ready)
    return (
      <div className="flex items-center justify-center rounded-lg border border-border bg-card px-4 py-10 text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading channels…
      </div>
    );

  return (
    <HasPriorPeriod.Provider value={w.hasPrevious}>
      <div className="space-y-10">
        {!devBypass && setup.data && setup.data.enabledChannels === null && (
          <ChooseChannelsPrompt
            canManage={setup.data.canManage}
            onSave={async (picked) => {
              await saveChannels({ data: { channels: picked } });
              await qc.invalidateQueries({ queryKey: setupKey });
            }}
          />
        )}

        <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
          <nav
            className="-mx-1 flex flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]"
            aria-label="Content sections"
          >
            <a
              href="#content-overview"
              className="whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              Overview
            </a>
            <a
              href="#content-cash"
              className="whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              Cash &amp; leads
            </a>
            {channels.map((c) => (
              <a
                key={c.id}
                href={`#channel-${c.id}`}
                className="flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <ChannelLogo id={c.id} size={14} />
                {c.name}
              </a>
            ))}
          </nav>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-2xs text-foreground/85">
            <span
              className={`h-1.5 w-1.5 rounded-full ${demo ? "bg-warning" : windsorMissing ? "bg-muted-foreground" : "bg-success"}`}
            />
            {demo
              ? "Mock data"
              : windsorMissing
                ? "Social & ads not connected"
                : "Live from Windsor.ai"}
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={refresh}
            disabled={loading}
            className="h-8 gap-1.5 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>

        {channels.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-card px-6 py-8 text-center text-sm text-muted-foreground">
            This workspace hasn&apos;t picked any social or ad channels.{" "}
            <Link
              to="/integrations"
              hash="content-channels"
              className="font-medium text-foreground hover:underline"
            >
              Pick them on Integrations
            </Link>
            .
          </div>
        ) : (
          <Overview
            channels={channels}
            loading={loading}
            windsorMissing={windsorMissing}
            reports={reports}
            timeframe={timeframe}
            cash={sales.data}
            socialSample={demo}
          />
        )}

        <CashSection
          report={sales.data}
          error={errText(sales.error)}
          loading={sales.isFetching}
          timeframe={timeframe}
          social={reports}
          socialSample={demo}
        />

        {channels.map((meta, i) => (
          <ChannelSection
            key={meta.id}
            meta={meta}
            report={reports[meta.id]}
            error={errors[meta.id] ?? null}
            loading={!!channelQueries[i]?.isFetching}
            timeframe={timeframe}
            windsorMissing={windsorMissing}
          >
            {(report) => renderSection(report, sales.data)}
          </ChannelSection>
        ))}

        <p className="text-xs text-muted-foreground">
          {demo
            ? "Mock data: made-up numbers run through the same calculations as live data."
            : "Social and ad numbers from Windsor.ai, cached for 15 minutes; platforms report with up to a day's delay."}{" "}
          Leads, calls and cash from this workspace.
        </p>
      </div>
    </HasPriorPeriod.Provider>
  );
}

/** Shown until a workspace picks its channels. Everything shows meanwhile. */
function ChooseChannelsPrompt({
  canManage,
  onSave,
}: {
  canManage: boolean;
  onSave: (picked: PlatformId[]) => Promise<void>;
}) {
  const [picked, setPicked] = useState<PlatformId[]>(CHANNELS.map((c) => c.id));
  const save = useMutation({
    mutationFn: () => onSave(picked),
    onSuccess: () => toast.success("Channels saved"),
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <div className="space-y-3 rounded-lg border border-border bg-card p-4">
      <div>
        <div className="text-sm font-semibold text-foreground">
          Which channels does this workspace use?
        </div>
        <p className="mt-0.5 max-w-2xl text-xs text-muted-foreground">
          {canManage
            ? "Untick the ones you don't post or run ads on and they won't show up here at all. You can change this any time on Integrations."
            : "Every channel shows until an owner or admin picks the ones this workspace uses."}
        </p>
      </div>
      {canManage && (
        <>
          <ChannelPicker value={picked} onChange={setPicked} disabled={save.isPending} />
          <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending}>
            {save.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            Save channels
          </Button>
        </>
      )}
    </div>
  );
}
