import { describe, expect, it } from "vitest";
import {
  buildRepUrl,
  channelByKey,
  memberForTag,
  pageProblem,
  repTag,
  tagIdPrefix,
  utmsOf,
} from "./rep-links";

const uid = "3F9A1C2B-0000-4000-8000-000000000001";

describe("rep links", () => {
  it("tags a rep by first name and user id", () => {
    expect(repTag("José Álvarez", uid)).toBe("jose-3f9a1c");
    expect(repTag(null, uid)).toBe("rep-3f9a1c");
    expect(tagIdPrefix("jose-3f9a1c")).toBe("3f9a1c");
    expect(tagIdPrefix("procurement")).toBeNull();
  });

  it("credits a tag to the member whose id it carries, even after a rename", () => {
    const members = [{ user_id: "aaaaaa00-0000" }, { user_id: uid.toLowerCase() }];
    expect(memberForTag("joseph-3f9a1c", members)?.user_id).toBe(uid.toLowerCase());
    expect(memberForTag("x-ffffff", members)).toBeNull();
  });

  it("adds the UTMs and keeps the page's own query", () => {
    const url = buildRepUrl("https://site.com/vsl?ref=ads&utm_source=old", {
      pageName: "Free Training VSL",
      channel: channelByKey("ig_dm")!,
      tag: "jose-3f9a1c",
      content: "Story reply",
    });
    expect(utmsOf(url)).toEqual({
      utm_source: "instagram",
      utm_medium: "dm",
      utm_campaign: "free-training-vsl",
      utm_term: "jose-3f9a1c",
      utm_content: "story-reply",
    });
    expect(new URL(url).searchParams.get("ref")).toBe("ads");
  });

  it("validates company pages", () => {
    expect(pageProblem({ name: "VSL", url: "site.com" }, [])).toMatch(/https/);
    expect(pageProblem({ name: "VSL", url: "javascript:alert(1)" }, [])).toBeTruthy();
    expect(
      pageProblem({ name: "vsl", url: "https://a.com" }, [{ id: "1", name: "VSL", url: "x" }]),
    ).toMatch(/already/);
    expect(pageProblem({ name: "VSL", url: "https://a.com/vsl" }, [])).toBeNull();
  });
});
