import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import {
  AI_MODEL,
  AiError,
  aiConfigured,
  askJson,
  askJsonText,
  askText,
  parseJsonLoose,
  sendToClaude,
  toAiError,
  type Send,
} from "./ai.server";
import { askSentinel } from "./sentinel.server";
import { DEFAULT_WORKSPACE_SETTINGS } from "./workspace-settings.functions";

type Params = Parameters<Send>[0];
type Reply = Awaited<ReturnType<Send>>;

function reply(content: Reply["content"], stop_reason: Reply["stop_reason"] = "end_turn"): Reply {
  return { content, stop_reason } as Reply;
}
const text = (t: string) => reply([{ type: "text", text: t, citations: null } as never]);

/** A fake Claude that records what it was sent and answers from a script. */
function fake(...answers: Reply[]) {
  const sent: Params[] = [];
  const send: Send = async (p) => {
    sent.push(structuredClone(p));
    const next = answers.shift();
    if (!next) throw new Error("no more scripted answers");
    return next;
  };
  return { send, sent };
}

describe("aiConfigured", () => {
  it("is on only when the Claude key is set", () => {
    expect(aiConfigured({ ANTHROPIC_API_KEY: "sk-ant-x" })).toBe(true);
    expect(aiConfigured({ ANTHROPIC_API_KEY: "  " })).toBe(false);
    expect(aiConfigured({ LOVABLE_API_KEY: "old" })).toBe(false);
  });
});

describe("sendToClaude", () => {
  it("says AI isn't set up, without calling out, when there's no key", async () => {
    await expect(
      sendToClaude({ max_tokens: 10, messages: [{ role: "user", content: "hi" }] }, { env: {} }),
    ).rejects.toMatchObject({ kind: "not_configured" });
  });

  it("always uses the app's model with refusal fallbacks on", async () => {
    const { send, sent } = fake(text("ok"));
    await askText({ system: "s", user: "u", send });
    expect(sent[0]).toMatchObject({
      model: AI_MODEL,
      fallbacks: "default",
      betas: ["server-side-fallback-2026-07-01"],
      system: "s",
      messages: [{ role: "user", content: "u" }],
      output_config: { effort: "medium" },
    });
  });

  it("turns a refusal or a cut-off answer into a plain message", async () => {
    await expect(
      askText({ system: "s", user: "u", send: fake(reply([], "refusal")).send }),
    ).rejects.toMatchObject({ kind: "refused" });
    await expect(
      askText({ system: "s", user: "u", send: fake(reply([], "max_tokens")).send }),
    ).rejects.toMatchObject({ kind: "too_long" });
  });
});

describe("askText / askJson", () => {
  it("returns the text, leaving out thinking", async () => {
    const { send } = fake(
      reply([
        { type: "thinking", thinking: "", signature: "x" } as never,
        { type: "text", text: "  The read.  ", citations: null } as never,
      ]),
    );
    expect(await askText({ system: "s", user: "u", send })).toBe("The read.");
  });

  it("caches a long fixed system prompt when asked", async () => {
    const { send, sent } = fake(text("ok"));
    await askText({ system: "KB", user: "u", cacheSystem: true, send });
    expect(sent[0].system).toEqual([
      { type: "text", text: "KB", cache_control: { type: "ephemeral" } },
    ]);
  });

  it("asks for the schema and parses the answer", async () => {
    const schema = {
      type: "object",
      properties: { score: { type: "number" } },
      required: ["score"],
      additionalProperties: false,
    };
    const { send, sent } = fake(text('{"score": 72}'));
    expect(await askJson<{ score: number }>({ system: "s", user: "u", schema, send })).toEqual({
      score: 72,
    });
    expect(sent[0].output_config?.format).toEqual({ type: "json_schema", schema });
  });

  it("reads JSON described in words, fenced or not", async () => {
    const { send } = fake(text('Here you go:\n```json\n{"bottlenecks": []}\n```'));
    expect(await askJsonText({ system: "s", user: "u", send })).toEqual({ bottlenecks: [] });
    await expect(
      askJsonText({ system: "s", user: "u", send: fake(text("no json here")).send }),
    ).rejects.toMatchObject({ kind: "invalid_json" });
  });
});

describe("parseJsonLoose", () => {
  it("finds the object or array in a reply", () => {
    expect(parseJsonLoose('[{"canonical":"Price"}]')).toEqual([{ canonical: "Price" }]);
    expect(parseJsonLoose('Sure.\n{"a": 1}\nDone.')).toEqual({ a: 1 });
    expect(parseJsonLoose("nothing")).toBeUndefined();
  });
});

describe("toAiError", () => {
  const headers = new Headers();
  it("tells an admin to check the key when Claude rejects it", () => {
    const e = toAiError(new Anthropic.AuthenticationError(401, undefined, "bad key", headers));
    expect(e.kind).toBe("bad_key");
    expect(e.message).toMatch(/ANTHROPIC_API_KEY in Vercel/);
  });
  it("says try again for rate limits and outages", () => {
    expect(toAiError(new Anthropic.RateLimitError(429, undefined, "slow", headers)).kind).toBe(
      "rate_limited",
    );
    expect(toAiError(new Anthropic.InternalServerError(529, undefined, "busy", headers)).kind).toBe(
      "busy",
    );
  });
  it("passes its own errors through", () => {
    const own = new AiError("x", "empty");
    expect(toAiError(own)).toBe(own);
  });
});

describe("askSentinel", () => {
  it("runs the tool Claude asks for and hands the result back before answering", async () => {
    const { send, sent } = fake(
      reply(
        [{ type: "tool_use", id: "t1", name: "nope_not_a_tool", input: {} } as never],
        "tool_use",
      ),
      text("Nothing to report."),
    );
    const out = await askSentinel(
      { from: () => ({}) },
      "org",
      DEFAULT_WORKSPACE_SETTINGS,
      [{ role: "user", content: "How's cash?" }],
      send,
    );
    expect(out.reply).toBe("Nothing to report.");
    expect(sent).toHaveLength(2);
    const last = sent[1].messages.at(-1)!;
    expect(last.role).toBe("user");
    expect(last.content).toEqual([
      {
        type: "tool_result",
        tool_use_id: "t1",
        content: JSON.stringify({ error: "Unknown tool: nope_not_a_tool" }),
        is_error: true,
      },
    ]);
  });
});
