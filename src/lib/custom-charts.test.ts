import { describe, expect, it } from "vitest";
import {
  MAX_SLICES,
  aggregateChart,
  chartTypesFor,
  describeChart,
  normalizeChart,
  parseCharts,
  timeGrain,
  type CustomChart,
} from "./custom-charts";

const range = { from: "2026-11-01", to: "2026-11-07" };

describe("splitting by a category", () => {
  it("sums cash by processor, counting only paid payments", () => {
    const rows = [
      { processor: "stripe", status: "paid", amount_cents: 100_00 },
      { processor: "stripe", status: "paid", amount_cents: 50_00 },
      { processor: "fanbasis", status: "paid", amount_cents: 300_00 },
      { processor: "stripe", status: "failed", amount_cents: 999_00 },
    ];
    expect(
      aggregateChart(rows, { dataset: "payments", measure: "cash", groupBy: "processor" }, range),
    ).toEqual([
      { label: "Commas", value: 300_00 },
      { label: "Stripe", value: 150_00 },
    ]);
  });

  it("names reps from the roster and puts unknowns under Not set", () => {
    const rows = [
      { status: "paid", closer_member_id: "a" },
      { status: "paid", closer_member_id: "a" },
      { status: "paid", closer_member_id: null },
    ];
    const out = aggregateChart(
      rows,
      { dataset: "payments", measure: "count", groupBy: "closer" },
      range,
      { memberName: (id) => (id === "a" ? "Ava" : undefined) },
    );
    expect(out).toEqual([
      { label: "Ava", value: 2 },
      { label: "Not set", value: 1 },
    ]);
  });

  it("folds the long tail into Other", () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({ source_connector: `src${i}` }));
    const out = aggregateChart(
      rows,
      { dataset: "leads", measure: "count", groupBy: "source" },
      range,
    );
    expect(out).toHaveLength(MAX_SLICES);
    expect(out.at(-1)).toEqual({ label: "Other", value: 12 - (MAX_SLICES - 1) });
  });
});

describe("over time", () => {
  it("fills every day in the range, including quiet ones", () => {
    const rows = [
      { created_at: "2026-11-02T10:00:00Z" },
      { created_at: "2026-11-02T18:00:00Z" },
      { created_at: "2026-11-05T09:00:00Z" },
      { created_at: "2026-12-01T09:00:00Z" }, // outside the range
    ];
    const out = aggregateChart(
      rows,
      { dataset: "leads", measure: "count", groupBy: "time" },
      range,
    );
    expect(out.map((p) => p.value)).toEqual([0, 2, 0, 0, 1, 0, 0]);
    expect(out[0].label).toBe("2026-11-01");
  });

  it("switches to weeks and months for longer ranges", () => {
    expect(timeGrain("2026-11-01", "2026-11-30")).toBe("day");
    expect(timeGrain("2026-01-01", "2026-06-30")).toBe("week");
    expect(timeGrain("2025-01-01", "2026-06-30")).toBe("month");
  });

  it("starts a month-grain series at the first month with data", () => {
    const rows = [{ created_at: "2026-10-03T00:00:00Z" }];
    const out = aggregateChart(
      rows,
      { dataset: "leads", measure: "count", groupBy: "time" },
      { from: "2000-01-01", to: "2026-11-30" },
    );
    expect(out.map((p) => p.label)).toEqual(["2026-10-01", "2026-11-01"]);
  });

  it("weeks start on Monday", () => {
    const rows = [{ start_date: "2026-11-04", contract_value_cents: 5 }]; // a Wednesday
    const out = aggregateChart(
      rows,
      { dataset: "clients", measure: "contract", groupBy: "time" },
      { from: "2026-08-01", to: "2026-11-30" },
    );
    expect(out.find((p) => p.value === 5)?.label).toBe("2026-11-02");
  });
});

describe("chart settings", () => {
  const base: CustomChart = {
    id: "c1",
    page: "/payments",
    title: "",
    type: "pie",
    dataset: "payments",
    measure: "cash",
    groupBy: "processor",
  };

  it("only offers pie for categories and line for time", () => {
    expect(chartTypesFor("time")).toEqual(["bar", "line"]);
    expect(chartTypesFor("processor")).toEqual(["bar", "pie"]);
    expect(normalizeChart({ ...base, groupBy: "time" }).type).toBe("bar");
  });

  it("resets a measure or split the new dataset doesn't have", () => {
    const c = normalizeChart({ ...base, dataset: "leads" });
    expect(c.measure).toBe("count");
    expect(c.groupBy).toBe("source");
  });

  it("describes itself", () => {
    expect(describeChart(base)).toBe("Cash collected by processor");
    expect(describeChart({ ...base, groupBy: "time" })).toBe("Cash collected over time");
  });

  it("drops stored charts it can't read", () => {
    expect(parseCharts([base, { id: "x", page: "/", dataset: "nope" }, null, "x"])).toEqual([base]);
    expect(parseCharts(undefined)).toEqual([]);
  });
});
