import { describe, expect, it } from "vitest";
import { iconPathFor, iconProblem, isIconPathFor, MAX_ICON_BYTES } from "./workspace-icon";

const ORG = "dd0ff382-473d-4070-8bc6-eb271f69997d";
const OTHER = "2822950a-ce8c-402e-a392-21867e652ff2";

describe("workspace icons", () => {
  it("accepts small PNG, JPG and WebP images only", () => {
    expect(iconProblem({ type: "image/png", size: 1000 })).toBeNull();
    expect(iconProblem({ type: "image/jpeg", size: MAX_ICON_BYTES })).toBeNull();
    expect(iconProblem({ type: "image/webp", size: 1 })).toBeNull();
    expect(iconProblem({ type: "image/svg+xml", size: 10 })).toMatch(/PNG, JPG or WebP/);
    expect(iconProblem({ type: "image/gif", size: 10 })).toMatch(/PNG, JPG or WebP/);
    expect(iconProblem({ type: "image/png", size: MAX_ICON_BYTES + 1 })).toMatch(/2 MB/);
  });

  it("stores an icon in its workspace's own folder", () => {
    expect(iconPathFor(ORG, "image/jpeg", 123)).toBe(`${ORG}/icon-123.jpg`);
    expect(iconPathFor(ORG.toUpperCase(), "image/webp", 5)).toBe(`${ORG}/icon-5.webp`);
  });

  it("only takes a path from the workspace being changed", () => {
    expect(isIconPathFor(ORG, iconPathFor(ORG, "image/png", 1))).toBe(true);
    expect(isIconPathFor(ORG, iconPathFor(OTHER, "image/png", 1))).toBe(false);
    expect(isIconPathFor(ORG, `${ORG}/../${OTHER}/icon-1.png`)).toBe(false);
    expect(isIconPathFor(ORG, `${ORG}/icon-1.svg`)).toBe(false);
    expect(isIconPathFor(ORG, `${ORG}/photo.png`)).toBe(false);
    expect(isIconPathFor(ORG, `${ORG}/icon-1.png/x`)).toBe(false);
  });
});
