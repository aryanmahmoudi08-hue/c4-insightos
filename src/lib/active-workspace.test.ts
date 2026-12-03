import { describe, expect, it } from "vitest";
import { cleanWorkspaceId, pickWorkspace } from "./active-workspace";

const ASCEND = "11111111-1111-4111-8111-111111111111";
const CLIENT = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const mine = [
  { org_id: CLIENT, created_at: "2026-12-03T00:00:00Z" },
  { org_id: ASCEND, created_at: "2026-05-18T00:00:00Z" },
];

describe("which workspace to act in", () => {
  it("uses the one asked for when the caller belongs to it", () => {
    expect(pickWorkspace(mine, CLIENT)?.org_id).toBe(CLIENT);
    expect(pickWorkspace(mine, CLIENT.toUpperCase())?.org_id).toBe(CLIENT);
  });

  it("never uses one the caller doesn't belong to: falls back to their oldest", () => {
    expect(pickWorkspace(mine, OTHER)?.org_id).toBe(ASCEND);
  });

  it("falls back to the oldest when nothing (or junk) was asked for", () => {
    expect(pickWorkspace(mine, null)?.org_id).toBe(ASCEND);
    expect(pickWorkspace(mine, "not-a-uuid")?.org_id).toBe(ASCEND);
  });

  it("is null for someone with no workspace", () => {
    expect(pickWorkspace([], CLIENT)).toBeNull();
  });

  it("only accepts well-formed ids", () => {
    expect(cleanWorkspaceId(` ${ASCEND} `)).toBe(ASCEND);
    expect(cleanWorkspaceId("x'; drop table")).toBeNull();
    expect(cleanWorkspaceId(undefined)).toBeNull();
  });
});
