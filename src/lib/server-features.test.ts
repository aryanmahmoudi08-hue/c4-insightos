import { describe, expect, it } from "vitest";
import { serverFeatures } from "./server-features.server";

describe("serverFeatures", () => {
  it("is off for anything whose keys aren't set", () => {
    const f = serverFeatures({});
    expect(f.ai).toBe(false);
    expect(f.metaAds).toBe(false);
    expect(typeof f.email).toBe("boolean");
  });

  it("turns AI on with its key, and Meta only with both of its keys", () => {
    expect(serverFeatures({ ANTHROPIC_API_KEY: "k" }).ai).toBe(true);
    expect(serverFeatures({ ANTHROPIC_API_KEY: "  " }).ai).toBe(false);
    expect(serverFeatures({ META_APP_ID: "1" }).metaAds).toBe(false);
    expect(serverFeatures({ META_APP_ID: "1", META_APP_SECRET: "s" }).metaAds).toBe(true);
  });

  it("only ever says yes or no", () => {
    const f = serverFeatures({ ANTHROPIC_API_KEY: "secret-value" });
    expect(Object.values(f).every((v) => typeof v === "boolean")).toBe(true);
  });
});
