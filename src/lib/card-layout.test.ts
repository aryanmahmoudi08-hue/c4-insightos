import { describe, expect, it } from "vitest";
import {
  EMPTY_LAYOUT,
  cardKey,
  cardPosition,
  moveKey,
  resetPageOrder,
  setSectionOrder,
  cardSource,
  isBandHidden,
  isCardHidden,
  isUnavailableValue,
  parseLayout,
  toggleBand,
  toggleCard,
  toggleIntegration,
} from "./card-layout";

describe("card keys", () => {
  it("slugs labels", () => {
    expect(cardKey("Cash Collected (30D)")).toBe("cash-collected-30d");
    expect(cardKey("  ROAS ")).toBe("roas");
  });
});

describe("where a card's data comes from", () => {
  it("maps connection-fed metrics to their integration", () => {
    expect(cardSource("Ad Spend")?.integration).toBe("meta");
    expect(cardSource("ROAS")?.integration).toBe("meta");
    expect(cardSource("VSL Plays")?.integration).toBe("wistia");
    expect(cardSource("Applications Submitted")?.integration).toBe("typeform");
    expect(cardSource("Calls Booked")?.integration).toBe("calendly");
    expect(cardSource("Cash Collected")?.integration).toBe("payments");
  });
  it("gives no Connect target where the gap isn't a connection", () => {
    expect(cardSource("MRR — Low Ticket")).toBeNull();
    expect(cardSource("Close Rate")).toBeNull();
  });
  it("recognises absence phrases", () => {
    expect(isUnavailableValue("Not tracked")).toBe(true);
    expect(isUnavailableValue("unavailable")).toBe(true);
    expect(isUnavailableValue("$0")).toBe(false);
    expect(isUnavailableValue(0)).toBe(false);
  });
});

describe("hiding", () => {
  it("hides a card on one page only", () => {
    const l = toggleCard(EMPTY_LAYOUT, "/dashboard/", "Ad Spend", "page");
    expect(isCardHidden(l, "/dashboard", "Ad Spend")).toBe(true);
    expect(isCardHidden(l, "/closer", "Ad Spend")).toBe(false);
    expect(
      isCardHidden(toggleCard(l, "/dashboard", "Ad Spend", "page"), "/dashboard", "Ad Spend"),
    ).toBe(false);
  });
  it("hides a card everywhere, and showing it again clears page hides too", () => {
    let l = toggleCard(EMPTY_LAYOUT, "/closer", "Cash Collected", "page");
    l = toggleCard(l, "/x", "Cash Collected", "everywhere");
    expect(isCardHidden(l, "/anything", "Cash Collected")).toBe(true);
    l = toggleCard(l, "/x", "Cash Collected", "everywhere");
    expect(isCardHidden(l, "/closer", "Cash Collected")).toBe(false);
  });
  it("hides every card an unused integration feeds", () => {
    const l = toggleIntegration(EMPTY_LAYOUT, "meta");
    expect(isCardHidden(l, "/dashboard", "Ad Spend")).toBe(true);
    expect(isCardHidden(l, "/dashboard", "ROAS")).toBe(true);
    expect(isCardHidden(l, "/dashboard", "Closes")).toBe(false);
  });
  it("hides a whole section on a page", () => {
    const l = toggleBand(EMPTY_LAYOUT, "/closer", "Payment quality");
    expect(isBandHidden(l, "/closer", "Payment Quality")).toBe(true);
    expect(isBandHidden(l, "/dashboard", "Payment quality")).toBe(false);
  });
  it("reads stored layouts tolerantly", () => {
    expect(parseLayout(null)).toEqual(EMPTY_LAYOUT);
    expect(parseLayout({ hiddenEverywhere: ["a", 3], hiddenCards: { "/x": ["b"] } })).toMatchObject(
      {
        hiddenEverywhere: ["a"],
        hiddenCards: { "/x": ["b"] },
      },
    );
  });
});

describe("card order", () => {
  it("moves a card to where it was dropped", () => {
    expect(moveKey(["a", "b", "c", "d"], "a", "c")).toEqual(["b", "c", "a", "d"]);
    expect(moveKey(["a", "b", "c", "d"], "d", "b")).toEqual(["a", "d", "b", "c"]);
    expect(moveKey(["a", "b"], "x", "b")).toEqual(["a", "b"]);
  });
  it("saves a section's order per page and resets it", () => {
    let l = setSectionOrder(EMPTY_LAYOUT, "/dashboard/", ["cash", "calls"]);
    expect(cardPosition(l, "/dashboard", "Calls")).toBe(2);
    expect(cardPosition(l, "/dashboard", "Cash")).toBe(1);
    expect(cardPosition(l, "/payments", "Cash")).toBeNull();
    l = setSectionOrder(l, "/dashboard", ["leads"]);
    expect(cardPosition(l, "/dashboard", "Calls")).toBe(2);
    expect(cardPosition(resetPageOrder(l, "/dashboard"), "/dashboard", "Cash")).toBeNull();
  });
  it("reads a stored order and drops junk", () => {
    expect(parseLayout({ cardOrder: { "/x": { a: 1, b: "2", c: Number.NaN } } }).cardOrder).toEqual(
      { "/x": { a: 1 } },
    );
  });
});
