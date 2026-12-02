import { describe, expect, it } from "vitest";
import { effectivePerm } from "./permissions";

describe("effectivePerm", () => {
  it("lets a member override win over every role", () => {
    expect(effectivePerm(["owner"], "payments", { can_view: true, can_edit: false }, [])).toEqual({
      can_view: true,
      can_edit: false,
    });
  });
  it("uses a role's explicit row before its default", () => {
    const rows = [{ role: "admin", resource: "payments", can_view: true, can_edit: true }];
    expect(effectivePerm(["admin"], "payments", null, rows).can_edit).toBe(true);
    expect(effectivePerm(["admin"], "payments", null, []).can_edit).toBe(false);
  });
  it("unions several roles", () => {
    expect(effectivePerm(["viewer", "growth_ops"], "payments", null, []).can_edit).toBe(true);
    expect(effectivePerm(["closer"], "payments", null, [])).toEqual({
      can_view: true,
      can_edit: false,
    });
  });
});
