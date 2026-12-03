import { KpiCard } from "@/components/kpi-card";
import { formatRangeLabel } from "@/lib/trend";
import type { DashboardState } from "./use-dashboard";

/** The Paid Ad Performance tiles. */
export function PaidAdPerformance({ dash }: { dash: DashboardState }) {
  const { range, money, adSpend, adAttributed, stats } = dash;
  return (
    <>
      {!!stats && (
        <div>
          <div className="mb-3 text-2xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Paid Ad Performance
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <KpiCard
              label="Ad Cash Collected"
              value={adAttributed?.hasData ? money(adAttributed.cashCents) : "Not tracked"}
              spectrum="hot"
              supporting={
                adAttributed?.hasData
                  ? `${formatRangeLabel(range)} · Meta/Google leads only`
                  : "No traffic-source attribution connected yet."
              }
              className={adAttributed?.hasData ? undefined : "opacity-70"}
            />
            <KpiCard
              label="Ad Total Revenue"
              value={adAttributed?.hasData ? money(adAttributed.revenueCents) : "Not tracked"}
              spectrum="hot"
              supporting={
                adAttributed?.hasData
                  ? `${formatRangeLabel(range)} · Meta/Google leads only`
                  : "No traffic-source attribution connected yet."
              }
              className={adAttributed?.hasData ? undefined : "opacity-70"}
            />
            <KpiCard
              label="Ad Spend"
              value={adSpend?.hasData ? money(adSpend.spendCents) : "Not tracked"}
              spectrum="hot"
              supporting={
                adSpend?.hasData ? formatRangeLabel(range) : "No acquisition spend connected yet."
              }
              className={adSpend?.hasData ? undefined : "opacity-70"}
            />
            <KpiCard
              label="ROAS"
              value={
                adSpend?.hasData &&
                adSpend.spendCents > 0 &&
                adAttributed?.hasData &&
                adAttributed.revenueCents > 0
                  ? `${(adAttributed.revenueCents / adSpend.spendCents).toFixed(2)}x`
                  : "Not tracked"
              }
              spectrum="hot"
              supporting={
                adSpend?.hasData && adAttributed?.hasData
                  ? "Ad total revenue ÷ ad spend"
                  : "Requires connected acquisition spend and traffic-source attribution."
              }
              className={
                adSpend?.hasData &&
                adSpend.spendCents > 0 &&
                adAttributed?.hasData &&
                adAttributed.revenueCents > 0
                  ? undefined
                  : "opacity-70"
              }
            />
          </div>
        </div>
      )}
    </>
  );
}
