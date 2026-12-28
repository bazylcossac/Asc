import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import * as claude from "../src/claude.ts";
import * as codex from "../src/codex.ts";
import type { Json } from "../src/programs.ts";
import type { Turn } from "../src/types.ts";

/**
 * Programs in the place of the real CLIs. They speak the same JSON lines and write down what
 * they received. `play` says what they answer.
 */
const FAKE = `
import { appendFileSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
const here = import.meta.dir;
const args = process.argv.slice(2);
if (args.includes("--version")) { console.log("codex-cli 999.0.0"); process.exit(); }
const play = JSON.parse(readFileSync(here + "/play.json", "utf8"));
const log = (entry) => appendFileSync(here + "/log", JSON.stringify(entry) + "\\n");
const say = (message) => console.log(JSON.stringify(message));
log({ args, key: process.env.ANTHROPIC_API_KEY ?? process.env.OPENAI_API_KEY ?? null, cwd: process.cwd() });
if (args.includes("auth")) { say(play.account); process.exit(play.account.loggedIn ? 0 : 1); }
console.log("A note for people");
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  log({ got: message });
  if (message.type === "user") play.reply.forEach(say);
  if (message.type === "control_request")
    say({ type: "control_response", response: { request_id: message.request_id, response: play[message.request.subtype] } });
  if (message.method && message.id !== undefined) {
    const answer = play[message.method];
    say({ id: message.id, ...(answer?.error ? { error: answer.error } : { result: answer ?? {} }) });
    if (message.method === "turn/start") play.reply.forEach(say);
  }
  // The rest of the reply waits until Asc has answered the requests in it.
  if (message.method === undefined && message.type === undefined && --play.waits === 0) play.rest.forEach(say);
  if (play.exits && (message.type === "user" || message.method === "turn/start")) process.exit(1);
}
log("saved");
`;

let root = "";
const { PATH } = process.env;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "asc-programs-")));
  process.env.PATH = root + delimiter + PATH;
  claude.forgetAccount();
});
afterEach(async () => {
  process.env.PATH = PATH;
  delete process.env.ANTHROPIC_API_KEY;
  await rm(root, { recursive: true, force: true });
});

async function install(name: string, play: object) {
  const program = join(root, name);
  await writeFile(join(root, "fake.mjs"), FAKE);
  await writeFile(join(root, "play.json"), JSON.stringify(play));
  await writeFile(program, `#!/bin/sh\nexec "${process.execPath}" "${root}/fake.mjs" "$@"\n`);
  await chmod(program, 0o755);
}

async function log(): Promise<Json[]> {
  const lines = (await readFile(join(root, "log"), "utf8")).trim().split("\n");
  return lines.map((line) => JSON.parse(line));
}

function turn(more: Partial<Turn> = {}) {
  const said: string[] = [];
  const sessions: string[] = [];
  const turn: Turn = {
    prompt: "Hi",
    images: [],
    model: null,
    effort: null,
    workspace: root,
    signal: new AbortController().signal,
    emit: (text) => void said.push(text),
    opened: (session) => void sessions.push(session),
    ...more,
  };
  return { turn, said, sessions };
}

// The connector starts `.exe` files on Windows, and a script cannot be one.
describe.skipIf(process.platform === "win32")("Claude Code", () => {
  const account = { loggedIn: true, authMethod: "claude.ai", subscriptionType: "max", email: "a@b.c" };
  const event = (event: object) => ({ type: "stream_event", session_id: "s1", event });
  const say = (text: string) => event({ type: "content_block_delta", delta: { type: "text_delta", text } });
  const block = event({ type: "content_block_start", content_block: { type: "text" } });
  const result = {
    type: "result",
    subtype: "success",
    result: "Two",
    usage: { input_tokens: 10, output_tokens: 5 },
    total_cost_usd: 0.1,
  };

  test("streams a reply without tools and lets the session be saved", async () => {
    process.env.ANTHROPIC_API_KEY = "from the terminal";
    await install("claude", {
      account,
      reply: [
        block,
        say("One"),
        { type: "assistant", message: { model: "claude-opus" } },
        block,
        say("Two"),
        result,
      ],
      get_context_usage: { totalTokens: 50, maxTokens: 1000 },
    });
    const path = join(root, "a.png");
    await writeFile(path, "picture");
    const { turn: ask, said, sessions } = turn({
      images: [{ path, type: "image/png" }],
      model: "opus",
      effort: "high",
      session: "s0",
    });
    const reply = await claude.answer(ask);
    expect(reply).toMatchObject({ text: "One\n\nTwo", model: "claude-opus" });
    // A resumed session reports the cost of all its replies.
    expect(reply.usage).toMatchObject({ costUsd: null, contextTokens: 50, contextWindow: 1000 });
    expect(said.join("")).toBe(reply.text);
    expect(new Set(sessions)).toEqual(new Set(["s1"]));

    const [status, started, asked, , end] = await log();
    expect(status.args).toEqual(["--safe-mode", "auth", "status"]);
    const { args, key, cwd } = started;
    expect([key, cwd]).toEqual([null, root]);
    const after = (flag: string) => args[args.indexOf(flag) + 1];
    expect(["--tools", "--model", "--effort", "--resume"].map(after)).toEqual(["", "opus", "high", "s0"]);
    expect(args).toContain("--strict-mcp-config");
    expect(asked.got.message.content).toEqual([
      { type: "image", source: { type: "base64", media_type: "image/png", data: btoa("picture") } },
      { type: "text", text: "Hi" },
    ]);
    expect(end).toBe("saved");
  });

  test("gets no permission for anything", async () => {
    const request = { type: "control_request", request_id: "r", request: { subtype: "can_use_tool" } };
    await install("claude", { account, reply: [request, say("No"), result] });
    await claude.answer(turn().turn);
    const refused = (await log()).find(({ got }) => got?.type === "control_response");
    expect(refused.got.response).toMatchObject({ subtype: "error", request_id: "r" });
  });

  test("explains why there is no reply", async () => {
    const failed = { type: "result", subtype: "error", is_error: true, result: "Limit reached" };
    await install("claude", { account, reply: [failed] });
    await expect(claude.answer(turn().turn)).rejects.toThrow("Limit reached");
    await install("claude", { account, reply: [{ ...result, result: " " }] });
    await expect(claude.answer(turn().turn)).rejects.toThrow("empty response");
    await install("claude", { account, reply: [], exits: true });
    await expect(claude.answer(turn().turn)).rejects.toThrow("exited early");
    claude.forgetAccount();
    await install("claude", { account: { loggedIn: false }, reply: [] });
    await expect(claude.answer(turn().turn)).rejects.toThrow("Sign in to Claude Code");
  });

  test("ends with a stopped reply", async () => {
    await install("claude", { account, reply: [say("One")] });
    const stop = new AbortController();
    const { turn: ask } = turn({ signal: stop.signal, emit: () => stop.abort() });
    await expect(claude.answer(ask)).rejects.toThrow();
  });

  test("reports the account, models and limits", async () => {
    await install("claude", {
      account,
      initialize: { claude_code_version: "2.0.0", models: [{ value: "opus", displayName: "Opus" }] },
      get_usage: {
        rate_limits: {
          five_hour: { utilization: 100, resets_at: "soon" },
          model_scoped: [{ display_name: "Opus", utilization: 5 }],
        },
      },
    });
    const found = await claude.details(root);
    expect(found).toMatchObject({ state: "connected", plan: "max", email: "a@b.c", version: "2.0.0", exhausted: true });
    expect(found.models.map(({ name }) => name)).toEqual(["Opus"]);
    expect(found.limits?.map(({ label }) => label)).toEqual(["5 hours", "Weekly · Opus"]);
    await install("claude", { account: { loggedIn: false } });
    expect((await claude.details(root)).state).toBe("signedOut");
  });
});

test("knows which Codex has a chat without tools", () => {
  for (const version of ["0.160.0", "0.160.10", "0.179.0", "1.0.0"]) expect(codex.isTooOld(version)).toBe(false);
  for (const version of ["0.138.0", "0.159.99", "0.160.0-alpha.1", "0.160.10-beta", "dev", null])
    expect(codex.isTooOld(version)).toBe(true);
});

describe.skipIf(process.platform === "win32")("Codex", () => {
  const signedIn = {
    initialize: { userAgent: "asc_connector/0.180.0 (Mac OS)" },
    "account/read": { account: { type: "chatgpt", planType: "plus", email: "a@b.c" } },
  };
  const thread = { thread: { id: "t1" }, model: "gpt" };
  const start = { ...signedIn, "thread/start": thread, "thread/resume": thread, "turn/start": { turn: { id: "n1" } } };
  const said = (text: string, phase?: string) => ({
    method: "item/completed",
    params: { item: { type: "agentMessage", text, phase } },
  });
  const done = (turn: object = { status: "completed" }) => ({ method: "turn/completed", params: { turn } });
  const tokens = (turnId: string, total: number) => ({
    method: "thread/tokenUsage/updated",
    params: { turnId, tokenUsage: { total: { totalTokens: total }, last: { inputTokens: 10, outputTokens: 2, totalTokens: 12 } } },
  });

  test("answers in a read-only thread and counts each call once", async () => {
    await install("codex", {
      ...start,
      reply: [
        { method: "item/agentMessage/delta", params: { delta: "Hel" } },
        said("Thinking", "commentary"),
        tokens("old", 5),
        tokens("n1", 12),
        tokens("n1", 12),
        said("Hello"),
        done(),
      ],
    });
    const { turn: ask, said: parts, sessions } = turn();
    const reply = await codex.answer(ask);
    expect(reply).toMatchObject({ text: "Hello", model: "gpt", usage: { inputTokens: 10, outputTokens: 2 } });
    expect([parts, sessions]).toEqual([["Hel"], ["t1"]]);

    const sent = (await log()).filter(({ got }) => got).map(({ got }) => got);
    const params = (method: string) => sent.find((message) => message.method === method)?.params;
    expect(params("thread/start")).toMatchObject({ sandbox: "read-only", approvalPolicy: "never" });
    expect(params("turn/start").sandboxPolicy).toEqual({ type: "readOnly", networkAccess: false });
    expect((await log()).find(({ args }) => args?.[0] === "app-server").args.join(" ")).toContain("--disable shell_tool --disable view_image");

    await codex.answer(turn({ session: "t0" }).turn);
    const resumed = (await log()).find(({ got }) => got?.method === "thread/resume");
    expect(resumed.got.params.threadId).toBe("t0");
  });

  test("starts none of the user's servers, also in a thread that goes on", async () => {
    const mcp_servers = { github: { command: "gh" }, "my.notes": { url: "https://notes.example", enabled: true } };
    await install("codex", { ...start, "config/read": { config: { mcp_servers } }, reply: [said("Hello"), done()] });
    await codex.answer(turn().turn);
    await codex.answer(turn({ session: "t0" }).turn);
    const sent = (await log()).filter(({ got }) => got).map(({ got }) => got);
    const opened = sent.filter(({ method }) => ["thread/start", "thread/resume"].includes(method));
    expect(opened.map(({ method }) => method)).toEqual(["thread/start", "thread/resume"]);
    for (const { params } of opened)
      expect(params.config).toEqual({ mcp_servers: { github: { enabled: false }, "my.notes": { enabled: false } } });
    expect(sent.find(({ method }) => method === "config/read").params).toEqual({ cwd: root });
  });

  test("does not chat with a version that has more tools", async () => {
    await install("codex", { ...start, initialize: { userAgent: "asc_connector/0.138.0 (Mac OS)" }, reply: [said("Hello"), done()] });
    await expect(codex.answer(turn().turn)).rejects.toThrow("Codex 0.160.0 or newer");
    expect((await log()).some(({ got }) => got?.method?.startsWith("thread/"))).toBe(false);
  });

  test("does not chat when Codex keeps its servers to itself", async () => {
    await install("codex", { ...start, "config/read": { error: { message: "Unknown method" } }, reply: [said("Hello"), done()] });
    await expect(codex.answer(turn().turn)).rejects.toThrow("Unknown method");
    expect((await log()).some(({ got }) => got?.method?.startsWith("thread/"))).toBe(false);
  });

  test("gets no permission for anything", async () => {
    await install("codex", {
      ...start,
      reply: [
        { id: 70, method: "item/commandExecution/requestApproval", params: {} },
        { id: 71, method: "item/tool/call", params: {} },
      ],
      waits: 2,
      rest: [said("No"), done()],
    });
    expect((await codex.answer(turn().turn)).text).toBe("No");
    const answers = (await log()).filter(({ got }) => got?.id >= 70).map(({ got }) => got);
    expect(answers).toMatchObject([
      { id: 70, result: { decision: "decline" } },
      { id: 71, error: { code: -32601 } },
    ]);
  });

  test("explains why there is no reply", async () => {
    const error = { message: '{"error":{"message":"Model not supported."}}' };
    await install("codex", { ...start, reply: [done({ status: "failed", error })] });
    await expect(codex.answer(turn().turn)).rejects.toThrow("Model not supported.");
    await install("codex", { ...start, "turn/start": { error }, reply: [] });
    await expect(codex.answer(turn().turn)).rejects.toThrow("Model not supported.");
    await install("codex", { ...start, reply: [done()] });
    await expect(codex.answer(turn().turn)).rejects.toThrow("empty response");
    await install("codex", { ...start, reply: [], exits: true });
    await expect(codex.answer(turn().turn)).rejects.toThrow("exited early");
    await install("codex", { ...start, "account/read": { account: { type: "apiKey" } } });
    await expect(codex.answer(turn().turn)).rejects.toThrow("Sign in to the Codex CLI");
  });

  test("reports the account, models and limits, and manages without the newer requests", async () => {
    await install("codex", {
      ...signedIn,
      "model/list": { data: [{ model: "gpt", displayName: "GPT", isDefault: true }, { model: "old", hidden: true }] },
      "account/rateLimits/read": { rateLimits: { primary: { usedPercent: 100, windowDurationMins: 10_080 }, rateLimitReachedType: "weekly" } },
    });
    const found = await codex.details(root);
    expect(found).toMatchObject({ state: "connected", plan: "plus", version: "0.180.0", exhausted: true });
    expect(found.models.map(({ id }) => id)).toEqual(["gpt"]);
    expect(found.limits?.map(({ label }) => label)).toEqual(["Weekly"]);
    const error = { message: "Unknown method" };
    await install("codex", { ...signedIn, "model/list": { error }, "account/rateLimits/read": { error } });
    expect(await codex.details(root)).toMatchObject({ state: "connected", models: [], limits: null });
  });
});
