import { start, type Json, type Running } from "./programs.ts";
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

/** The model gets no tools, plugins or network, as in Asc Desktop. */
const SERVER = [
  "app-server",
  "--listen",
  "stdio://",
  "--disable",
  "shell_tool",
  // It opens any picture on the computer.
  "--disable",
  "view_image",
  "--disable",
  "apps",
  "--disable",
  "plugins",
  "-c",
  "features.multi_agent=false",
  "-c",
  "features.multi_agent_v2=false",
  "-c",
  'web_search="disabled"',
];

/** Older versions cannot take `view_image` away from the model. The same as in `codex.rs`. */
const OLDEST = "0.160.0";

export function isTooOld(version: string | null): boolean {
  const numbers = (text: string | null) =>
    (/^(\d+)\.(\d+)\.(\d+)(?![\d-])/.exec(text ?? "") ?? []).slice(1).map(Number);
  const [found, oldest] = [numbers(version), numbers(OLDEST)];
  if (!found.length) return true;
  const at = oldest.findIndex((number, index) => number !== found[index]);
  return at >= 0 && found[at]! < oldest[at]!;
}

/** One `codex app-server`, which answers requests and reports what happens in between. */
class Server {
  private next = 1;
  private readonly child: Running;
  private readonly messages: AsyncIterator<Json>;

  private constructor(child: Running) {
    this.child = child;
    this.messages = child.messages[Symbol.asyncIterator]();
  }

  static async open(workspace: string, signal: AbortSignal) {
    const server = new Server(await start("codex", SERVER, { workspace, signal }));
    const hello = await server.request("initialize", {
      clientInfo: { name: "asc_connector", title: "Asc", version: "1" },
    });
    server.child.write({ method: "initialized" });
    const { account } = await server.request("account/read", { refreshToken: false });
    // "asc_connector/0.160.0 (Mac OS …)"
    const version = /\/(\S+)/.exec(text(hello.userAgent))?.[1] ?? null;
    if (isTooOld(version)) {
      server.stop();
      throw new Error(`Asc needs Codex ${OLDEST} or newer. Update the Codex CLI and try again.`);
    }
    return { server, account, version };
  }

  send(method: string, params: Json): number {
    const id = this.next++;
    this.child.write({ id, method, params });
    return id;
  }

  /** The next message that is not a request to Asc. Those are refused. */
  async read(): Promise<Json> {
    for (;;) {
      const { done, value } = await this.messages.next();
      if (done)
        throw new Error("Codex exited early. Check that the CLI is up to date and signed in.");
      if (value.method === undefined || value.id === undefined) return value;
      this.child.write(
        value.method.endsWith("/requestApproval")
          ? { id: value.id, result: { decision: "decline" } }
          : { id: value.id, error: { code: -32601, message: "Unsupported request in Asc chat" } },
      );
    }
  }

  async request(method: string, params: Json): Promise<Json> {
    const id = this.send(method, params);
    for (;;) {
      const message = await this.read();
      if (message.id !== id) continue;
      if (message.error) throw new Error(readable(text(message.error.message)));
      return message.result ?? {};
    }
  }

  /**
   * The settings of a thread, as in Asc Desktop. Codex starts every MCP server of the user, also
   * for a chat without tools, and their tools do not ask Asc. Without this answer there is no chat.
   */
  async config(workspace: string): Promise<Json> {
    const { config } = await this.request("config/read", { cwd: workspace });
    const names = Object.keys(config?.mcp_servers ?? {});
    return { mcp_servers: Object.fromEntries(names.map((name) => [name, { enabled: false }])) };
  }

  stop() {
    this.child.stop();
  }
}

/** Codex passes some API errors through as JSON. */
export function readable(error: string): string {
  try {
    return text(JSON.parse(error)?.error?.message) || error;
  } catch {
    return error || "Codex did not complete this response.";
  }
}

export function accountState(account: Json): Status["state"] {
  if (!account) return "signedOut";
  return account.type === "chatgpt" ? "connected" : "otherAuth";
}

/** Reads the account, models and limits without sending a prompt. */
export async function details(workspace: string): Promise<Status> {
  const { server, account, version } = await Server.open(workspace, AbortSignal.timeout(12_000));
  try {
    const state = accountState(account);
    if (state !== "connected") return status(state, { version });
    const found = status(state, {
      version,
      plan: plan(account.planType),
      email: text(account.email) || null,
    });
    // Older CLIs may lack these requests. The account alone is enough to chat.
    const list = await server.request("model/list", {}).catch(() => null);
    if (list) found.models = readModels(list.data);
    const usage = await server.request("account/rateLimits/read", {}).catch(() => null);
    if (usage) {
      found.limits = readLimits(usage);
      found.exhausted =
        usage.ordinaryUsageAllowed === false || !!usage.rateLimits?.rateLimitReachedType;
    }
    return found;
  } finally {
    server.stop();
  }
}

export function readModels(list: Json): Model[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((model) => model.hidden !== true && typeof model.model === "string")
    .map((model) => ({
      id: model.model,
      resolved: model.model,
      name: text(model.displayName),
      description: text(model.description),
      efforts: (model.supportedReasoningEfforts ?? []).map((effort: Json) =>
        text(effort.reasoningEffort),
      ),
      defaultEffort: text(model.defaultReasoningEffort) || null,
      isDefault: model.isDefault === true,
      older: false,
    }));
}

function period(minutes: unknown): string {
  if (typeof minutes !== "number") return "Limit";
  if (minutes === 10_080) return "Weekly";
  if (minutes > 1440 && minutes % 1440 === 0) return `${minutes / 1440} days`;
  return minutes % 60 === 0 ? `${minutes / 60} hours` : `${minutes} minutes`;
}

export function readLimits(usage: Json): Limit[] {
  const single = usage.rateLimits ?? {};
  const all = Object.values<Json>(usage.rateLimitsByLimitId ?? {});
  // The general allowance comes first, then limits of particular models.
  const other = (bucket: Json) => Number(bucket.limitId !== single.limitId);
  const buckets = all.length ? all.sort((a, b) => other(a) - other(b)) : [single];
  return buckets.flatMap((bucket) =>
    [bucket.primary, bucket.secondary]
      .filter((window) => typeof window?.usedPercent === "number")
      .map((window) => ({
        label: period(window.windowDurationMins) + (bucket.limitName ? ` · ${bucket.limitName}` : ""),
        usedPercent: window.usedPercent,
        windowMinutes: window.windowDurationMins ?? null,
        resetsAt: window.resetsAt ?? null,
      })),
  );
}

/** Adds one model call to the turn. Codex reports tokens only, so there is no cost. */
export function addUsage(usage: Usage, report: Json) {
  const last = report.last ?? {};
  usage.inputTokens += count(last.inputTokens);
  usage.cachedTokens += count(last.cachedInputTokens);
  usage.outputTokens += count(last.outputTokens);
  usage.contextTokens = last.totalTokens ?? null;
  usage.contextWindow = report.modelContextWindow ?? null;
}

export async function answer(turn: Turn): Promise<Reply> {
  const { server, account } = await Server.open(turn.workspace, turn.signal);
  try {
    if (accountState(account) !== "connected")
      throw new Error("Sign in to the Codex CLI with your ChatGPT account (codex login).");
    const config = await server.config(turn.workspace);
    const opened = await server.request(turn.session ? "thread/resume" : "thread/start", {
      ...(turn.session ? { threadId: turn.session } : {}),
      cwd: turn.workspace,
      approvalPolicy: "never",
      approvalsReviewer: "user",
      sandbox: "read-only",
      config,
      developerInstructions: CHAT_INSTRUCTIONS,
    });
    const threadId = text(opened.thread?.id);
    if (!threadId) throw new Error("Codex did not open a conversation.");
    turn.opened(threadId);
    const request = server.send("turn/start", {
      threadId,
      approvalPolicy: "never",
      sandboxPolicy: { type: "readOnly", networkAccess: false },
      model: turn.model,
      effort: turn.effort,
      input: [
        { type: "text", text: turn.prompt },
        ...turn.images.map(({ path }) => ({ type: "localImage", path })),
      ],
    });
    const usage: Usage = {
      inputTokens: 0,
      cachedTokens: 0,
      outputTokens: 0,
      costUsd: null,
      contextTokens: null,
      contextWindow: null,
      durationMs: null,
    };
    let turnId: unknown;
    let total = "";
    let streamed = "";
    let final = "";
    for (;;) {
      const { id, error, result, method, params = {} } = await server.read();
      if (id === request) {
        if (error) throw new Error(readable(text(error.message)));
        turnId = result?.turn?.id;
      }
      if (method === "item/agentMessage/delta") {
        streamed += text(params.delta);
        turn.emit(text(params.delta));
      }
      // Resuming repeats the previous turn's report, and a report can arrive twice.
      if (method === "thread/tokenUsage/updated" && params.turnId === turnId) {
        const sum = JSON.stringify(params.tokenUsage?.total);
        if (sum !== total) addUsage(usage, params.tokenUsage ?? {});
        total = sum;
      }
      if (
        method === "item/completed" &&
        params.item?.type === "agentMessage" &&
        params.item.phase !== "commentary"
      )
        final = text(params.item.text);
      if (method !== "turn/completed") continue;
      if (params.turn?.status !== "completed")
        throw new Error(readable(text(params.turn?.error?.message)));
      const whole = final || streamed;
      if (!whole.trim()) throw new Error("Codex returned an empty response.");
      return { text: whole, model: turn.model ?? (text(opened.model) || null), usage };
    }
  } finally {
    server.stop();
  }
}
