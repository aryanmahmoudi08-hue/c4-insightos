import { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ChannelMeta } from "@/lib/content-dash/channels";
import { PlatformReport } from "@/lib/content-dash/types";
import { formatNumber } from "@/lib/content-dash/format";
import ChannelLogo from "@/components/content-dash/ui/ChannelLogo";

interface ChannelSectionProps {
  meta: ChannelMeta;
  report: PlatformReport | undefined;
  error: string | null;
  loading: boolean;
  timeframe: string;
  /** True when the workspace has no Windsor.ai key at all. */
  windsorMissing?: boolean;
  children: (report: PlatformReport) => ReactNode;
}

export default function ChannelSection({
  meta,
  report,
  error,
  loading,
  timeframe,
  windsorMissing,
  children,
}: ChannelSectionProps) {
  return (
    <section id={`channel-${meta.id}`} className="scroll-mt-20 border-t border-border pt-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div>
            <div className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: meta.color }}
                aria-hidden
              />
              {meta.kind === "paid" ? "Paid channel" : "Organic channel"}
            </div>
            <h2 className="flex items-center gap-2 text-xl font-semibold tracking-[-0.015em] text-foreground">
              <ChannelLogo id={meta.id} size={22} />
              {meta.name}
            </h2>
            <p className="text-sm text-muted-foreground">
              {report?.accountName ? `${report.accountName} · ` : ""}
              {report?.summary.followers != null
                ? `${formatNumber(report.summary.followers)} ${meta.followerNoun}`
                : timeframe}
            </p>
          </div>
        </div>
        <div className="text-right text-xs text-muted-foreground">
          <p>{timeframe}</p>
          {meta.note && <p className="mt-0.5">{meta.note}</p>}
        </div>
      </div>

      {error ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          Couldn&apos;t load {meta.name}: {error}
        </div>
      ) : !report ? (
        <div className="rounded-lg border border-border bg-card px-4 py-10 text-center text-sm text-muted-foreground">
          {loading ? `Loading ${meta.name}…` : "No data."}
        </div>
      ) : report.status === "not_connected" ? (
        <div className="rounded-lg border border-dashed border-border bg-card px-6 py-10 text-center">
          {windsorMissing ? (
            <>
              <p className="text-sm font-medium text-foreground">{meta.name}: Not tracked</p>
              <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
                {meta.name} numbers come through Windsor.ai. Paste the workspace&apos;s Windsor.ai
                API key on Integrations, and connect {meta.windsorConnector} inside Windsor.
              </p>
              <Link
                to="/integrations"
                hash="content-channels"
                className="mt-3 inline-flex h-8 items-center rounded-md border border-border px-3 text-xs font-medium text-foreground hover:bg-muted"
              >
                Connect on Integrations
              </Link>
            </>
          ) : (
            <>
              <p className="text-sm font-medium text-foreground">
                No {meta.name} data for this period
              </p>
              <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
                Windsor.ai returned nothing for {meta.name} in these dates. Platforms report with a
                delay of up to a day, so Today is often empty. If {meta.windsorConnector} isn&apos;t
                connected in Windsor yet, connect it at onboard.windsor.ai; the first sync can take
                a few hours.
              </p>
            </>
          )}
        </div>
      ) : (
        <div className={`space-y-4 transition-opacity ${loading ? "opacity-60" : ""}`}>
          {children(report)}
        </div>
      )}
    </section>
  );
}
