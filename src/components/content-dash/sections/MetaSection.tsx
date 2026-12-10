import { CashReport, MetaAd, MetaCampaign, MetaReport } from "@/lib/content-dash/types";
import { CHANNEL_BY_ID } from "@/lib/content-dash/channels";
import { formatMoney, formatNumber, formatValue, truncate } from "@/lib/content-dash/format";
import KpiCard from "@/components/content-dash/ui/KpiCard";
import Panel from "@/components/content-dash/ui/Panel";
import TimeChart from "@/components/content-dash/ui/TimeChart";
import DataTable, { Column } from "@/components/content-dash/ui/DataTable";
import BreakdownList from "@/components/content-dash/ui/BreakdownList";
import Thumb from "@/components/content-dash/ui/Thumb";

const COLOR = CHANNEL_BY_ID.meta.color;

const AD_COLUMNS: Column<MetaAd>[] = [
  {
    key: "ad",
    label: "Ad",
    render: (a) => (
      <span className="flex items-center gap-2.5">
        <Thumb src={a.thumbnailUrl} alt="" color={COLOR} />
        <span className="max-w-[220px]">
          <span className="block text-foreground">{truncate(a.name, 48)}</span>
          {a.campaign && (
            <span className="block text-2xs text-muted-foreground">{truncate(a.campaign, 40)}</span>
          )}
        </span>
      </span>
    ),
  },
  {
    key: "spend",
    label: "Spend",
    align: "right",
    sortValue: (a) => a.spend,
    render: (a) => formatMoney(a.spend),
  },
  {
    key: "imp",
    label: "Impressions",
    align: "right",
    sortValue: (a) => a.impressions,
    render: (a) => formatNumber(a.impressions),
  },
  {
    key: "clicks",
    label: "Link clicks",
    align: "right",
    sortValue: (a) => a.linkClicks,
    render: (a) => formatNumber(a.linkClicks),
  },
  {
    key: "ctr",
    label: "CTR",
    align: "right",
    hint: "Link clicks ÷ impressions",
    sortValue: (a) => a.ctr,
    render: (a) => formatValue(a.ctr, "percent"),
  },
  {
    key: "cpc",
    label: "CPC",
    align: "right",
    hint: "Spend ÷ link clicks",
    sortValue: (a) => a.cpc,
    render: (a) => formatValue(a.cpc, "money"),
  },
  {
    key: "leads",
    label: "Leads",
    align: "right",
    hint: "Leads Meta reports (its own pixel / lead forms)",
    sortValue: (a) => a.leads,
    render: (a) => formatNumber(a.leads),
  },
  {
    key: "cpl",
    label: "Cost / lead",
    align: "right",
    sortValue: (a) => a.costPerLead,
    render: (a) => formatValue(a.costPerLead, "money"),
  },
  {
    key: "hook",
    label: "Hook rate",
    align: "right",
    hint: "3-second plays ÷ impressions (video ads)",
    sortValue: (a) => a.hookRate,
    render: (a) => formatValue(a.hookRate, "percent"),
  },
  {
    key: "hold",
    label: "Hold rate",
    align: "right",
    hint: "ThruPlays ÷ 3-second plays (video ads)",
    sortValue: (a) => a.holdRate,
    render: (a) => formatValue(a.holdRate, "percent"),
  },
];

const CAMPAIGN_COLUMNS: Column<MetaCampaign>[] = [
  {
    key: "name",
    label: "Campaign",
    render: (c) => <span className="text-foreground">{truncate(c.name, 50)}</span>,
  },
  {
    key: "ads",
    label: "Ads",
    align: "right",
    sortValue: (c) => c.ads,
    render: (c) => formatNumber(c.ads),
  },
  {
    key: "spend",
    label: "Spend",
    align: "right",
    sortValue: (c) => c.spend,
    render: (c) => formatMoney(c.spend),
  },
  {
    key: "imp",
    label: "Impressions",
    align: "right",
    sortValue: (c) => c.impressions,
    render: (c) => formatNumber(c.impressions),
  },
  {
    key: "ctr",
    label: "CTR",
    align: "right",
    sortValue: (c) => c.ctr,
    render: (c) => formatValue(c.ctr, "percent"),
  },
  {
    key: "leads",
    label: "Leads",
    align: "right",
    sortValue: (c) => c.leads,
    render: (c) => formatNumber(c.leads),
  },
  {
    key: "cpl",
    label: "Cost / lead",
    align: "right",
    sortValue: (c) => c.costPerLead,
    render: (c) => formatValue(c.costPerLead, "money"),
  },
];

/** What the ads actually produced in the pipeline, against what was spent. */
function SalesFromAds({ report, cash }: { report: MetaReport; cash: CashReport }) {
  const row = cash.byPlatform.find((r) => r.platform === "Meta Ads");
  const spend = report.totals.spend;
  const pick = (k: "leads" | "booked" | "showed" | "closed" | "cashCents") => ({
    current: row ? (k === "cashCents" ? row.current[k] / 100 : row.current[k]) : 0,
    previous: row ? (k === "cashCents" ? row.previous[k] / 100 : row.previous[k]) : 0,
  });
  const per = (k: "leads" | "booked" | "closed") => {
    const v = pick(k);
    return {
      current: spend.current !== null && v.current > 0 ? spend.current / v.current : null,
      previous: spend.previous !== null && v.previous > 0 ? spend.previous / v.previous : null,
    };
  };
  const cashC = pick("cashCents");
  const roas = {
    current: spend.current ? cashC.current / spend.current : null,
    previous: spend.previous ? cashC.previous / spend.previous : null,
  };
  return (
    <Panel
      title="What the ads brought in"
      subtitle="Leads whose utm_source is Meta or whose traffic source is Meta Ads · cost = Meta ad spend ÷ these counts"
    >
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <KpiCard label="Leads from Meta Ads" value={pick("leads")} />
        <KpiCard label="Calls booked" value={pick("booked")} />
        <KpiCard label="Closes" value={pick("closed")} />
        <KpiCard label="Cash collected" value={cashC} format="money" />
        <KpiCard
          label="Cost per lead"
          value={per("leads")}
          format="money"
          lowerIsBetter
          hint="Spend ÷ leads credited to Meta Ads here (not Meta's own lead count)"
        />
        <KpiCard label="Cost per booked call" value={per("booked")} format="money" lowerIsBetter />
        <KpiCard label="Cost per close" value={per("closed")} format="money" lowerIsBetter />
        <KpiCard label="ROAS" value={roas} format="decimal" hint="Cash collected ÷ ad spend" />
      </div>
    </Panel>
  );
}

export default function MetaSection({
  report,
  cash,
}: {
  report: MetaReport;
  cash: CashReport | undefined;
}) {
  const t = report.totals;
  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard label="Ad spend" value={t.spend} format="money" />
        <KpiCard label="Impressions" value={t.impressions} format="compact" />
        <KpiCard
          label="CPM"
          value={t.cpm}
          format="money"
          lowerIsBetter
          hint="Spend per 1,000 impressions"
        />
        <KpiCard label="Link clicks" value={t.linkClicks} />
        <KpiCard
          label="Link CTR"
          value={t.ctr}
          format="percent"
          pointsChange
          hint="Link clicks ÷ impressions"
        />
        <KpiCard label="Cost per click" value={t.cpc} format="money" lowerIsBetter />
        <KpiCard
          label="Leads (Meta)"
          value={t.leads}
          hint="Leads Meta reports from its pixel and lead forms"
        />
        <KpiCard label="Cost per lead (Meta)" value={t.costPerLead} format="money" lowerIsBetter />
        <KpiCard label="Landing page views" value={t.landingPageViews} />
        <KpiCard
          label="Hook rate"
          value={t.hookRate}
          format="percent"
          pointsChange
          hint="3-second plays ÷ impressions, video ads only"
        />
        <KpiCard
          label="Hold rate"
          value={t.holdRate}
          format="percent"
          pointsChange
          hint="ThruPlays ÷ 3-second plays, video ads only"
        />
        <KpiCard label="Ads running" value={t.activeAds} hint="Ads with spend in the period" />
      </div>

      {cash ? (
        <SalesFromAds report={report} cash={cash} />
      ) : (
        <p className="rounded-lg border border-dashed border-border bg-card px-4 py-3 text-xs text-muted-foreground">
          Cost per booked call, cost per close and ROAS show here once sales have loaded.
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title="Daily spend">
          <TimeChart
            data={report.days}
            series={[{ key: "spend", label: "Spend", color: COLOR }]}
            kind="bar"
            format="money"
          />
        </Panel>
        <Panel title="Leads per day (Meta)">
          <TimeChart
            data={report.days}
            series={[{ key: "leads", label: "Leads", color: COLOR }]}
            kind="bar"
            format="number"
          />
        </Panel>
      </div>

      <Panel
        title="Ads"
        subtitle="Ads with spend in this period · numbers are for this period only"
      >
        <DataTable
          rows={report.ads}
          columns={AD_COLUMNS}
          rowKey={(a) => a.id}
          defaultSort="spend"
        />
      </Panel>

      <Panel title="Campaigns">
        <DataTable
          rows={report.campaigns}
          columns={CAMPAIGN_COLUMNS}
          rowKey={(c) => c.name}
          defaultSort="spend"
        />
      </Panel>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        <BreakdownList
          title="Where the spend went"
          subtitle="By app the ad ran on"
          items={report.placements}
          color={COLOR}
        />
      </div>
    </>
  );
}
