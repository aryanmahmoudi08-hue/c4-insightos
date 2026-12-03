// Every AI feature in the app runs on Claude through this one file.
// Server-only: the key never leaves the server.
import Anthropic from "@anthropic-ai/sdk";

export const AI_MODEL = "claude-sonnet-5-5";
export const AI_KEY_ENV = "ANTHROPIC_API_KEY";

type Env = Record<string, string | undefined>;

/** Yes/no only — whether this deployment has a Claude key. */
export function aiConfigured(env: Env = process.env): boolean {
  return Boolean(env[AI_KEY_ENV]?.trim());
}

export type AiErrorKind =
  | "not_configured"
  | "bad_key"
  | "rate_limited"
  | "busy"
  | "unreachable"
  | "rejected"
  | "refused"
  | "too_long"
  | "empty"
  | "invalid_json";

/** A failure with a message that can be shown to the person who clicked. */
export class AiError extends Error {
  constructor(
    message: string,
    readonly kind: AiErrorKind,
  ) {
    super(message);
    this.name = "AiError";
  }
}

export const AI_NOT_CONFIGURED = "AI isn't set up on this deployment yet.";

type Params = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type Reply = Anthropic.Beta.BetaMessage;
/** Sends one request. Swapped out in tests. */
export type Send = (params: Params) => Promise<Reply>;

let cached: { key: string; client: Anthropic } | null = null;
function defaultSend(key: string): Send {
  if (cached?.key !== key) cached = { key, client: new Anthropic({ apiKey: key }) };
  const client = cached.client;
  // Streamed so long answers don't hit the HTTP timeout; we only want the end result.
  return (params) => client.beta.messages.stream(params).finalMessage();
}

/** Turns an SDK error into something a person can act on. */
export function toAiError(e: unknown): AiError {
  if (e instanceof AiError) return e;
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError)
    return new AiError(
      `Claude rejected the key on this deployment. Check ${AI_KEY_ENV} in Vercel.`,
      "bad_key",
    );
  if (e instanceof Anthropic.RateLimitError)
    return new AiError("Claude is rate-limited right now. Try again in a minute.", "rate_limited");
  if (e instanceof Anthropic.APIConnectionError)
    return new AiError("Couldn't reach Claude. Try again in a moment.", "unreachable");
  if (e instanceof Anthropic.APIError) {
    if (e.status === undefined || e.status >= 500)
      return new AiError("Claude is busy right now. Try again shortly.", "busy");
    const detail = (e.message || `HTTP ${e.status}`).slice(0, 200);
    return new AiError(`Claude couldn't take this request: ${detail}`, "rejected");
  }
  return new AiError(`AI request failed: ${e instanceof Error ? e.message : String(e)}`, "busy");
}

export type AskOptions = {
  system: string;
  user: string;
  /** How hard Claude thinks. Quick sorting jobs use "low". */
  effort?: "low" | "medium" | "high";
  maxTokens?: number;
  /** Cache a long, fixed system prompt (e.g. a knowledge base) between calls. */
  cacheSystem?: boolean;
  env?: Env;
  send?: Send;
};

/** One request to Claude, with the deployment's model and safeguards. */
export async function sendToClaude(
  req: Omit<Params, "model" | "betas" | "fallbacks">,
  opts: { env?: Env; send?: Send } = {},
): Promise<Reply> {
  let send = opts.send;
  if (!send) {
    const key = (opts.env ?? process.env)[AI_KEY_ENV]?.trim();
    if (!key) throw new AiError(AI_NOT_CONFIGURED, "not_configured");
    send = defaultSend(key);
  }
  let reply: Reply;
  try {
    reply = await send({
      ...req,
      model: AI_MODEL,
      // If Claude declines on safety grounds, the API retries on a fallback
      // model inside the same call instead of failing outright.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    } as Params);
  } catch (e) {
    throw toAiError(e);
  }
  if (reply.stop_reason === "refusal")
    throw new AiError("Claude declined to answer this one.", "refused");
  if (reply.stop_reason === "max_tokens")
    throw new AiError(
      "Claude's answer ran too long and was cut off. Try a narrower ask.",
      "too_long",
    );
  return reply;
}

/** The text of a reply (thinking blocks and the like are left out). */
export function textOf(reply: Pick<Reply, "content">): string {
  return reply.content
    .map((b) => (b.type === "text" ? b.text : ""))
    .join("")
    .trim();
}

function request(opts: AskOptions, format?: Record<string, unknown>) {
  return sendToClaude(
    {
      max_tokens: opts.maxTokens ?? 32000,
      system: opts.cacheSystem
        ? [{ type: "text", text: opts.system, cache_control: { type: "ephemeral" } }]
        : opts.system,
      messages: [{ role: "user", content: opts.user }],
      output_config: {
        effort: opts.effort ?? "medium",
        ...(format ? { format: { type: "json_schema", schema: format } } : {}),
      },
    },
    opts,
  );
}

/** Free-form answer (markdown or prose). */
export async function askText(opts: AskOptions): Promise<string> {
  const text = textOf(await request(opts));
  if (!text) throw new AiError("Claude returned an empty answer.", "empty");
  return text;
}

/** An answer that is guaranteed to match `schema` (JSON Schema, objects closed). */
export async function askJson<T>(
  opts: AskOptions & { schema: Record<string, unknown> },
): Promise<T> {
  const text = textOf(await request(opts, opts.schema));
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new AiError("Claude returned malformed JSON.", "invalid_json");
  }
}

/** For prompts that describe their JSON in words rather than a schema. */
export async function askJsonText<T>(opts: AskOptions): Promise<T> {
  const parsed = parseJsonLoose(textOf(await request(opts)));
  if (parsed === undefined) throw new AiError("Claude returned malformed JSON.", "invalid_json");
  return parsed as T;
}

/** The JSON value in a reply, allowing for ```json fences or a lead-in line. */
export function parseJsonLoose(text: string): unknown {
  const unfenced = text
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```\s*$/, "")
    .trim();
  try {
    return JSON.parse(unfenced);
  } catch {
    /* look for the outermost object or array */
  }
  const starts = [unfenced.indexOf("{"), unfenced.indexOf("[")].filter((i) => i >= 0);
  if (!starts.length) return undefined;
  const start = Math.min(...starts);
  const end = unfenced.lastIndexOf(unfenced[start] === "{" ? "}" : "]");
  if (end <= start) return undefined;
  try {
    return JSON.parse(unfenced.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

/** The message to show for any failure from this file. */
export function aiErrorMessage(e: unknown): string {
  return toAiError(e).message;
}
