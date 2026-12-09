/** One day of the cash hero chart: that day's amounts plus the totals so far. */
export interface RunningMoneyPoint {
  d: string;
  cash: number;
  revenue: number;
  cashToDate: number;
  revenueToDate: number;
}

/**
 * Turns daily cash/revenue (USD cents) into running totals for the period.
 * The series is kept in the order given (already oldest first): its day keys
 * are "MM-DD", so sorting them would put Jan 2 before Dec 28 in a range that
 * crosses New Year. The last point's totals are the period's totals.
 * A non-finite day counts as 0, never as a guess.
 */
export function runningMoneyTotals(
  series: ReadonlyArray<{ d: string; cash: number; revenue: number }>,
): RunningMoneyPoint[] {
  let cashToDate = 0;
  let revenueToDate = 0;
  return series.map((point) => {
    const cash = Number.isFinite(point.cash) ? point.cash : 0;
    const revenue = Number.isFinite(point.revenue) ? point.revenue : 0;
    cashToDate += cash;
    revenueToDate += revenue;
    return { d: point.d, cash, revenue, cashToDate, revenueToDate };
  });
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Dec 9" for a dashboard day key, either "MM-DD" or "YYYY-MM-DD".
 * Returns the key unchanged if it isn't one of those. */
export function dayKeyLabel(d: string): string {
  const m = /^(?:\d{4}-)?(\d{2})-(\d{2})$/.exec(d);
  if (!m) return d;
  const month = MONTHS[Number(m[1]) - 1];
  const day = Number(m[2]);
  return month && day >= 1 && day <= 31 ? `${month} ${day}` : d;
}
