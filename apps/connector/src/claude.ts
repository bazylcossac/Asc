import { readFile } from "node:fs/promises";
import { output, start, type Json, type Running } from "./programs.ts";
import {
  CHAT_INSTRUCTIONS,
  count,
  plan,
  status,
  text,
  type Limit,
  type Model,
  type Reply,
  type Status,
  type Turn,
  type Usage,
} from "./types.ts";

/** Built-in tools and the user's own hooks, plugins and MCP servers stay off. */
const STREAM = [
  "--safe-mode",
  "--print",
  "--verbose",
  "--input-format",
  "stream-json",
  "--output-format",
  "stream-json",
  "--tools",
  "",
  "--strict-mcp-config",
  "--permission-mode",
  "dontAsk",
];

export function accountState(account: Json): Status["state"] {
  if (account?.loggedIn === false) return "signedOut";
  if (account?.loggedIn !== true) return "unavailable";
  const own =
    account.authMethod === "claude.ai" &&
    [undefined, null, "firstParty"].includes(account.apiProvider) &&
    [undefined, null, "none"].includes(account.apiKeySource);
  return own ? "connected" : "otherAuth";
}

/** Checking the account starts the CLI, which takes a moment, so a recent result is enough. */
const FRESH_MS = 300_000;
let confirmedAt = -Infinity;
export const forgetAccount = () => void (confirmedAt = -Infinity);

async function readAccount(workspace: string): Promise<Json> {
  // The CLI also prints JSON when signed out and then reports a failure.
  const { text } = await output("claude", ["--safe-mode", "auth", "status"], workspace, 12_000);
  let account: Json = null;
  try {
    account = JSON.parse(text);
  } catch {
    // An old version prints a sentence.
  }
  confirmedAt = accountState(account) === "connected" ? Date.now() : -Infinity;
  return account;
}

export const signedIn = async (workspace: string) =>
  Date.now() - confirmedAt < FRESH_MS ||
  accountState(await readAccount(workspace)) === "connected";

const control = (id: string, subtype: string) => ({
  type: "control_request",
  request_id: id,
  request: { subtype },
});

/** Reads the account, models and limits without sending a prompt. */
export async function details(workspace: string): Promise<Status> {
  const account = await readAccount(workspace);
  const state = accountState(account);
  if (state !== "connected") return status(state);
  const found = status(state, {
    plan: plan(account.subscriptionType),
    email: text(account.email) || null,
  });
  // Older CLIs lack these requests. The account alone is enough to chat.
  const signal = AbortSignal.timeout(8000);
  const child = await start("claude", STREAM, { workspace, signal });
  child.write(control("models", "initialize"));
  child.write(control("limits", "get_usage"));
  let waiting = 2;
  for await (const message of child.messages) {
    if (message.type !== "control_response") continue;
    const { request_id: id, response } = message.response ?? {};
    if (id === "models") {
      found.models = readModels(response?.models);
      found.version = text(response?.claude_code_version) || null;
    }
    if (id === "limits") found.limits = readLimits(response?.rate_limits);
    if (!--waiting) break;
  }
  child.stop();
  found.exhausted = !!found.limits?.some((limit) => limit.usedPercent >= 100);
  return found;
}

/** The `default` entry repeats another model, so it only marks that model. */
export function readModels(list: Json): Model[] {
  if (!Array.isArray(list)) return [];
  const preset = list.find((model) => model.value === "default")?.resolvedModel;
  const models = list
    .filter((model) => model.value !== "default" && typeof model.value === "string")
    .map((model) => ({
      id: model.value,
      resolved: text(model.resolvedModel),
      name: text(model.displayName),
      description: text(model.description),
      efforts: (model.supportedEffortLevels ?? []).map(text),
      defaultEffort: null,
      isDefault: false,
      older: model.overflow === true,
    }));
  const marked = models.find((model) => preset && model.resolved === preset);
  if (marked) marked.isDefault = true;
  return models;
}

function readLimits(limits: Json): Limit[] | null {
  if (!limits || typeof limits !== "object") return null;
  const read = (label: string, windowMinutes: number, window: Json): Limit[] =>
    typeof window?.utilization === "number"
      ? [{ label, usedPercent: window.utilization, windowMinutes, resetsAt: window.resets_at ?? null }]
      : [];
  return [
    ...read("5 hours", 300, limits.five_hour),
    ...read("Weekly", 10_080, limits.seven_day),
    ...(limits.model_scoped ?? []).flatMap((window: Json) =>
      window.display_name ? read(`Weekly · ${window.display_name}`, 10_080, window) : [],
    ),
  ];
}

/** Claude Code reports uncached input separately. Asc stores the whole prompt. */
export function readUsage(result: Json, resumed: boolean): Usage {
  const used = result.usage ?? {};
  const cachedTokens = count(used.cache_read_input_tokens);
  const inputTokens =
    count(used.input_tokens) + count(used.cache_creation_input_tokens) + cachedTokens;
  const outputTokens = count(used.output_tokens);
  const since = result.model_usage_since_last_result;
  const [model] = Object.values<Json>(result.modelUsage ?? {});
  return {
    inputTokens,
    cachedTokens,
    outputTokens,
    // After --resume the total covers the whole session, not this reply.
    costUsd: since
      ? Object.values<Json>(since).reduce((sum, { costUSD }) => sum + count(costUSD), 0)
      : resumed
        ? null
        : (result.total_cost_usd ?? null),
    contextTokens: inputTokens + outputTokens,
    contextWindow: model?.contextWindow ?? null,
    durationMs: null,
  };
}

/** Finds how full the context is. The answer is complete, so a failure here means nothing. */
async function readContext(child: Running, usage: Usage) {
  child.write(control("context", "get_context_usage"));
  const read = (async () => {
    for await (const message of child.messages) {
      if (message.type !== "control_response") continue;
      const { totalTokens, maxTokens } = message.response?.response ?? {};
      if (typeof totalTokens === "number" && typeof maxTokens === "number")
        Object.assign(usage, { contextTokens: totalTokens, contextWindow: maxTokens });
      return;
    }
  })();
  await Promise.race([read, new Promise((resolve) => setTimeout(resolve, 3000))]);
}

export async function answer(turn: Turn): Promise<Reply> {
  const { workspace, signal, session } = turn;
  if (!(await signedIn(workspace)))
    throw new Error(
      "Sign in to Claude Code with your Claude account (claude auth login), then refresh connections.",
    );
  const content: Json[] = await Promise.all(
    turn.images.map(async ({ path, type }) => ({
      type: "image",
      source: { type: "base64", media_type: type, data: await readFile(path, "base64") },
    })),
  );
  content.push({ type: "text", text: turn.prompt });
  const child = await start(
    "claude",
    [
      ...STREAM,
      "--include-partial-messages",
      "--disable-slash-commands",
      "--append-system-prompt",
      CHAT_INSTRUCTIONS,
      ...(turn.model ? ["--model", turn.model] : []),
      ...(turn.effort ? ["--effort", turn.effort] : []),
      ...(session ? ["--resume", session] : []),
    ],
    { workspace, signal },
  );
  child.write({ type: "user", message: { role: "user", content } });
  let streamed = "";
  let model: string | null = null;
  const say = (part: string) => {
    streamed += part;
    turn.emit(part);
  };
  // A loop over the messages would end them, and the context is still to be read.
  const messages = child.messages[Symbol.asyncIterator]();
  for (let next = await messages.next(); !next.done; next = await messages.next()) {
    const message = next.value;
    if (typeof message.session_id === "string") turn.opened(message.session_id);
    if (message.type === "assistant") model = text(message.message?.model) || model;
    if (message.type === "control_request")
      child.write({
        type: "control_response",
        response: {
          subtype: "error",
          request_id: message.request_id,
          error: "Unsupported request in Asc chat",
        },
      });
    if (message.type === "stream_event") {
      const { type, content_block: block, delta } = message.event ?? {};
      if (type === "content_block_start" && block?.type === "text" && streamed) say("\n\n");
      if (type === "content_block_delta" && delta?.type === "text_delta") say(text(delta.text));
    }
    if (message.type !== "result") continue;
    if (message.is_error === true || message.subtype !== "success")
      throw new Error(
        text(message.result) ||
          text(message.errors?.[0]) ||
          "Claude Code could not finish this response.",
      );
    const whole = streamed.trim() ? streamed : text(message.result);
    if (!whole.trim()) throw new Error("Claude Code returned an empty response.");
    const usage = readUsage(message, !!session);
    await readContext(child, usage);
    // Claude Code writes the session before it exits, and the next message resumes it.
    await child.finish();
    return { text: whole, model, usage };
  }
  throw new Error("Claude Code exited early. Update the CLI and check your sign-in.");
}
