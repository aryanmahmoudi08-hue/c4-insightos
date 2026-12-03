import { describe, expect, it } from "vitest";
import { exactIlike } from "./payment-client.server";

describe("exactIlike", () => {
  it("matches an email exactly, so an underscore isn't a wildcard", () => {
    expect(exactIlike(" jo_ann%x@example.com ")).toBe("jo\\_ann\\%x@example.com");
    expect(exactIlike("plain@example.com")).toBe("plain@example.com");
  });
});
