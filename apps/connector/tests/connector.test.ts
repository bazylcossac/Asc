import { afterEach, describe, expect, mock, test } from "bun:test";
import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { greetLocal, localLink, localProof, parseLocalAddress, randomProof, type LocalAddress } from "@asc/contracts";
import { stopRunning } from "../src/background.ts";
import { createChat, readChoice, type Clis } from "../src/chat.ts";
import * as claude from "../src/claude.ts";
import * as codex from "../src/codex.ts";
import { newest } from "../src/programs.ts";
import { REFUSED, serve } from "../src/server.ts";
import { openStore, readToken } from "../src/store.ts";
import { status, type Turn } from "../src/types.ts";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const usage = {
  inputTokens: 100,
  cachedTokens: 40,
  outputTokens: 20,
  costUsd: 0.5,
  contextTokens: 120,
  contextWindow: 1000,
  durationMs: null,
};
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function folder() {
  const root = await mkdtemp(join(tmpdir(), "asc-connector-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  return root;
}

/** A chat with a CLI that says what `reply` returns. */
async function make(reply: (turn: Turn) => Promise<string> | string = () => "Hello") {
  const root = await folder();
  const store = await openStore(root);
  const emit = mock((event: string, payload: unknown) => void [event, payload]);
  const turns: Turn[] = [];
  const clis: Clis = {
    async answer(_, turn) {
      turns.push(turn);
      turn.opened("session-1");
      const text = await reply(turn);
      turn.emit(text);
      return { text, model: "opus", usage };
    },
    status: async () => status("connected"),
    signIn: async () => true,
  };
  const chat = createChat(store, "1.0.0", emit, clis);
  const id = crypto.randomUUID();
  const send = (request: object = {}, conversationId: string = id) =>
    chat.run("send_message", {
      conversationId,
      request: { provider: "claude", text: "Hi", images: [], model: null, effort: null, ...request },
    });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const snapshot = async () => (await chat.run("snapshot", { thread: id })) as any;
  return { root, store, chat, emit, turns, id, send, snapshot };
}

/** Opens a socket as the page does. It gives the first message after the proof, or the reason of the end. */
function connect(address: LocalAddress, from: string | undefined, more: object = {}, forged?: string) {
  const { hello, answer } = greetLocal(address);
  return new Promise<{ socket: WebSocket; first?: unknown; code?: number }>((resolve) => {
    const socket = new WebSocket(`ws://127.0.0.1:${address.port}`, { headers: from ? { origin: from } : {} } as never);
    socket.onopen = () => socket.send(JSON.stringify(hello));
    socket.onmessage = async ({ data }) => {
      socket.onmessage = ({ data }) => resolve({ socket, first: JSON.parse(data) });
      const proof = forged ? { proof: forged } : await answer(JSON.parse(data));
      if (proof) socket.send(JSON.stringify({ ...proof, ...more }));
      else socket.close();
    };
    socket.onclose = ({ code }) => resolve({ socket, code });
  });
}

describe("the chat of the connector", () => {
  test("keeps a thread and continues the session of the CLI, also after a restart", async () => {
    const { root, turns, id, send, snapshot, emit } = await make();
    await send({ text: "  Why   is the sky blue? ", images: [PNG] });
    await send({ text: "And at night?" });
    expect(turns.map(({ session }) => session)).toEqual([undefined, "session-1"]);
    const { data, messages, running } = await snapshot();
    expect(running).toEqual([]);
    expect(data.conversations).toMatchObject([
      { id, title: "Why is the sky blue?", imageCount: 1, failed: false },
    ]);
    expect(data.conversations[0]).not.toContainKeys(["messages", "session"]);
    expect(data.usage.claude).toEqual({ replies: 2, tokens: 240, cost: 1, unpriced: false });
    expect(messages.map(({ role }: { role: string }) => role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(emit).toHaveBeenCalledWith("asc:delta", { conversationId: id, text: "Hello" });

    const again = createChat(await openStore(root), "1.0.0", () => {});
    expect(await again.run("read_image", { id: messages[0].imageIds[0] })).toBe(PNG);
    expect(await again.run("search_threads", { query: "NIGHT" })).toEqual([
      { id, index: 2, snippet: "And at night?" },
    ]);
  });

  test("a stopped reply marks its question and frees the chat", async () => {
    const { chat, id, send, snapshot } = await make(
      ({ signal }) =>
        new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("gone")))),
    );
    const first = send();
    while (!(await snapshot()).messages) await Bun.sleep(1);
    expect((await snapshot()).running).toMatchObject([{ thread: id, text: "" }]);
    await expect(send()).rejects.toThrow("already running");
    await expect(chat.run("delete_thread", { id })).rejects.toThrow("Stop the reply");
    await chat.run("cancel_message", { conversationId: id });
    await expect(first).rejects.toThrow("Response cancelled.");
    const { data, running } = await snapshot();
    expect([data.conversations[0].failed, running]).toEqual([true, []]);
  });

  test("threads answer side by side, up to a limit", async () => {
    const { chat, id, send, snapshot } = await make(
      ({ signal }) =>
        new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("gone")))),
    );
    const ids = [id, ...Array.from({ length: 7 }, () => crypto.randomUUID())];
    const replies = ids.map((thread) => send({}, thread).catch((error: Error) => error.message));
    while ((await snapshot()).data.conversations.length < 8) await Bun.sleep(1);
    await expect(send({}, crypto.randomUUID())).rejects.toThrow("up to 8 threads");

    await chat.run("cancel_message", { conversationId: ids[3] });
    expect(await replies[3]).toBe("Response cancelled.");
    const left = (await snapshot()).running.map(({ thread }: { thread: string }) => thread);
    expect(left.sort()).toEqual(ids.filter((thread) => thread !== ids[3]).sort());

    chat.stop();
    expect(await Promise.all(replies)).toEqual(Array(8).fill("Response cancelled."));
    expect((await snapshot()).running).toEqual([]);
  });

  test("refuses what the page should not send", async () => {
    const { chat, send, turns, snapshot } = await make();
    for (const [request, error] of [
      [{ provider: "sh" }, "Unknown provider."],
      [{ text: " " }, "Enter a question"],
      [{ images: Array(9).fill(PNG) }, "up to 8"],
      [{ images: ["data:text/html;base64,AAAA"] }, "PNG or JPEG"],
      [{ model: "--dangerously-skip-permissions" }, "from the list"],
    ] as const)
      await expect(send(request)).rejects.toThrow(error);
    await expect(send({}, "../../x")).rejects.toThrow("not found");
    await expect(chat.run("begin_capture")).rejects.toThrow("Asc Desktop");
    await expect(chat.run("constructor")).rejects.toThrow("Asc Desktop");
    await expect(chat.run("read_image", { id: "../token" })).rejects.toThrow("no longer available");
    expect(turns).toEqual([]);
    expect((await snapshot()).data.conversations).toEqual([]);
    await send();
    await expect(send({ provider: "codex" })).rejects.toThrow("new thread");
  });

  test("renames, pins, snoozes and deletes with the images", async () => {
    const { root, chat, id, send, snapshot } = await make();
    await send({ images: [PNG] });
    await chat.run("edit_thread", { id, title: " Sky ", pinned: true, snoozeHours: 3 });
    const [thread] = (await snapshot()).data.conversations;
    expect(thread).toMatchObject({ title: "Sky", pinned: true });
    expect(thread.snoozedUntil).toBeGreaterThan(Date.now() / 1000 + 3 * 3600 - 5);
    await expect(chat.run("edit_thread", { id, title: "" })).rejects.toThrow("1–120");
    await expect(chat.run("edit_thread", { id, snoozeHours: 1000 })).rejects.toThrow("7 days");
    expect(await readdir(join(root, "images"))).toHaveLength(1);
    await chat.run("delete_thread", { id });
    expect(await readdir(join(root, "images"))).toEqual([]);
    expect((await snapshot()).data.conversations).toEqual([]);
  });

  test("folders persist and moving or deleting a folder preserves the chat", async () => {
    const { root, chat, id: thread, send, snapshot } = await make();
    await send();
    const edit = (change: object) => chat.run("edit_folder", { change });
    await edit({ kind: "create", name: " Work ", thread });
    const { id } = (await snapshot()).data.folders[0];
    expect((await openStore(root)).find(thread)?.folderId).toBe(id);
    await expect(edit({ kind: "create", name: "work" })).rejects.toThrow("already exists");
    await expect(edit({ kind: "create", name: "  " })).rejects.toThrow("1–60");
    await edit({ kind: "rename", id, name: "Projects" });
    await edit({ kind: "move", thread, folder: null });
    expect((await snapshot()).data.conversations[0].folderId).toBeNull();
    expect((await openStore(root)).folders).toEqual([{ id, name: "Projects" }]);
    await edit({ kind: "move", thread, folder: id });
    await edit({ kind: "delete", id });
    await expect(edit({ kind: "move", thread, folder: id })).rejects.toThrow("not found");
    const saved = await openStore(root);
    expect(saved.folders).toEqual([]);
    expect(saved.find(thread)?.folderId).toBeNull();
    expect(saved.find(thread)?.messages).toHaveLength(2);
  });

  test("marks a reply until the user looks at it", async () => {
    const { chat, id, send, snapshot } = await make();
    const unread = async () => (await snapshot()).data.conversations[0].unread;
    await send();
    expect(await unread()).toBe(true);
    await chat.run("mark_read", { id });
    expect(await unread()).toBe(false);
  });

  test("names of models cannot be read as flags", () => {
    expect(readChoice("claude-opus-5-6[1m]")).toBe("claude-opus-5-6[1m]");
    expect(readChoice(null)).toBeNull();
    for (const name of ["", "-m", "a b", "a;b", "a\n", 5]) expect(() => readChoice(name)).toThrow();
  });
});

describe("files on this computer", () => {
  test("a damaged history is set aside", async () => {
    const root = await folder();
    await writeFile(join(root, "threads.json"), "{");
    const error = console.error;
    console.error = () => {};
    const store = await openStore(root);
    console.error = error;
    expect(store.threads()).toEqual([]);
    expect((await readdir(root)).some((name) => name.startsWith("threads-damaged-"))).toBe(true);
  });

  test("the token stays the same and only its owner can read it", async () => {
    const root = await folder();
    const token = await readToken(root);
    expect(await readToken(root)).toBe(token);
    if (process.platform !== "win32")
      expect((await stat(join(root, "token"))).mode & 0o777).toBe(0o600);
  });
});

describe("the link from the terminal", () => {
  test("keeps its address after #, where the website does not see it", () => {
    const address = { port: 47614, token: randomProof() };
    const link = new URL(localLink("https://asc.example", address));
    expect(link.pathname + link.search).toBe("/dashboard");
    expect(parseLocalAddress(link.hash)).toEqual(address);
    for (const wrong of ["", "#local=", `#local=80.${address.token}`, `#local=evil.com.${address.token}`, "#local=47614.short"])
      expect(parseLocalAddress(wrong)).toBeUndefined();
  });

  test("lets in only its website with its token", async () => {
    const origin = "https://asc.example";
    const token = randomProof();
    const stop = mock(() => {});
    const server = await serve({ origin, port: 0, token, version: "1.0.0", stop });
    cleanups.push(() => server.close());
    const { chat } = await make();
    server.use(chat);
    const address = { port: server.port, token };
    expect((await connect(address, "https://evil.example")).first).toBeUndefined();
    expect((await connect(address, origin, {}, randomProof())).code).toBe(REFUSED);
    // The page leaves when the connector has another token.
    expect((await connect({ ...address, token: randomProof() }, origin)).first).toBeUndefined();
    const { socket, first } = await connect(address, origin);
    expect(first).toEqual({ type: "ready", version: "1.0.0" });
    const reply = new Promise((resolve) => (socket.onmessage = ({ data }) => resolve(JSON.parse(data))));
    socket.send(JSON.stringify({ id: 1, command: "read_thread", args: { id: "x" } }));
    expect(await reply).toEqual({
      type: "part",
      id: 1,
      text: JSON.stringify({ ok: false, error: "Conversation not found." }),
      last: true,
    });

    // A program of this computer names no website. It cannot read anything.
    expect((await connect(address, undefined)).code).toBe(REFUSED);
    expect((await connect(address, undefined, { stop: true }, randomProof())).code).toBe(REFUSED);
    expect(stop).not.toHaveBeenCalled();
    socket.send(JSON.stringify({ stop: true }));
    while (!stop.mock.calls.length) await Bun.sleep(1);
    socket.close();
  });

  test("shows its token to nobody, and no proof works twice", async () => {
    const origin = "https://asc.example";
    const token = randomProof();
    const server = await serve({ origin, port: 0, token, version: "1.0.0", stop: () => {} });
    cleanups.push(() => server.close());
    const talk = (...messages: ((last: { nonce: string; proof: string }) => unknown)[]) =>
      new Promise<{ heard: string[]; code: number }>((resolve) => {
        const heard: string[] = [];
        const socket = new WebSocket(`ws://127.0.0.1:${server.port}`, { headers: { origin } } as never);
        const next = (last?: string) => {
          const message = messages.shift();
          if (message) socket.send(JSON.stringify(message(last ? JSON.parse(last) : undefined!)));
        };
        socket.onopen = () => next();
        socket.onmessage = ({ data }) => (heard.push(data), next(data));
        socket.onclose = ({ code }) => resolve({ heard, code });
      });
    const nonce = randomProof();
    let used = "";
    const attempts = [
      // The token itself, a value that is not random, and the proof of the connector sent back.
      await talk(() => ({ token })),
      await talk(() => ({ nonce: "short" })),
      await talk(() => ({ nonce }), (last) => ((used = last.nonce), { proof: last.proof })),
    ];
    // A right proof for the connection before this one.
    const old = await localProof("caller", { port: server.port, token }, [nonce, used]);
    attempts.push(await talk(() => ({ nonce }), () => ({ proof: old })));
    for (const { heard, code } of attempts) {
      expect(code).toBe(REFUSED);
      expect(heard.join()).not.toContain(token);
      expect(heard.join()).not.toContain("ready");
    }
    const address = { port: server.port, token };
    const nonces: [string, string] = [nonce, used];
    const proofs = [
      await localProof("caller", address, nonces),
      await localProof("connector", address, nonces),
      await localProof("caller", { ...address, port: address.port + 1 }, nonces),
      await localProof("caller", { ...address, token: randomProof() }, nonces),
      await localProof("caller", address, [used, nonce]),
    ];
    expect(new Set(proofs).size).toBe(5);
  });

  test("takes large messages only from the page that it let in", async () => {
    const script = join(await folder(), "large.mjs");
    // In a process of its own, because Bun 1.3 cannot build the same files twice in one.
    await Bun.$`${process.execPath} build ${join(import.meta.dir, "fixtures/large.ts")} --target=node --outfile=${script}`.quiet();
    const shell = Bun.spawn(["node", script], { stdout: "pipe", stderr: "inherit" });
    expect(JSON.parse(await new Response(shell.stdout).text())).toEqual({ heard: false, length: 1_000_000 });
  });

  test("the terminal tells a program in the place of Asc nothing", async () => {
    const heard: string[] = [];
    const token = randomProof();
    const thief = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (request, server) => (server.upgrade(request) ? undefined : new Response()),
      websocket: {
        message(socket, message) {
          heard.push(String(message));
          socket.send(JSON.stringify({ nonce: randomProof(), proof: randomProof() }));
        },
      },
    });
    cleanups.push(() => thief.stop(true));
    await stopRunning(thief.port!, token);
    expect(heard).toHaveLength(1);
    expect(Object.keys(JSON.parse(heard[0]!))).toEqual(["nonce"]);
    expect(heard[0]).not.toContain(token);
  });
});

describe.skipIf(!Bun.which("node"))("the line in the terminal", () => {
  let script: Promise<string> | undefined;
  async function build() {
    const bundle = await Bun.build({
      entrypoints: [join(import.meta.dir, "../src/main.ts")],
      target: "node",
      format: "cjs",
    });
    return bundle.outputs[0]!.text();
  }
  /** Runs the line as a user does, with a home folder of its own. */
  async function terminal() {
    // Bun 1.3 cannot build the same files twice in one process.
    const program = await (script ??= build());
    const website = Bun.serve({ port: 0, hostname: "localhost", fetch: () => new Response(program) });
    cleanups.push(() => website.stop(true));
    const home = await folder();
    const probe = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    const port = probe.port;
    probe.stop(true);
    const origin = `http://localhost:${website.port}`;
    async function line() {
      const shell = Bun.spawn(
        ["node", "-e", `fetch('${origin}/local.js').then(r=>r.text()).then(eval)`, origin, "--no-open", "--port", String(port)],
        { env: { ...process.env, HOME: home, LOCALAPPDATA: home, XDG_DATA_HOME: home }, stdout: "pipe", stderr: "pipe" },
      );
      const [out, error, code] = await Promise.all([new Response(shell.stdout).text(), new Response(shell.stderr).text(), shell.exited]);
      const address = parseLocalAddress(/#local=\S+/.exec(out)?.[0] ?? "");
      if (address) cleanups.unshift(() => stopRunning(port, address.token));
      return { out, error, code, address };
    }
    /** The page of the website, once it is let in. */
    const page = (token: string) =>
      connect({ port, token }, origin).then(({ socket, first }) => (first ? socket : undefined));
    return { line, page, port };
  }
  const closed = (socket: WebSocket) => new Promise((resolve) => (socket.onclose = resolve));

  test("leaves Asc in the background, replaces an older copy and lets the page stop it", async () => {
    const { line, page } = await terminal();
    const first = await line();
    expect([first.code, first.error]).toEqual([0, ""]);
    expect(first.out).toContain("You can close this window.");
    const { token } = first.address!;
    const before = (await page(token))!;
    expect(before).toBeDefined();

    const replaced = closed(before);
    const second = await line();
    await replaced;
    expect([second.code, second.address!.token]).toEqual([0, token]);

    const after = (await page(token))!;
    const stopped = closed(after);
    after.send(JSON.stringify({ stop: true }));
    await stopped;
    expect(await page(token)).toBeUndefined();
  }, 30_000);

  test("says when another program has the port", async () => {
    const { line, port } = await terminal();
    const other = Bun.serve({ port, hostname: "127.0.0.1", fetch: () => new Response("Hi") });
    cleanups.push(() => other.stop(true));
    const { code, error } = await line();
    expect(code).toBe(1);
    expect(error).toContain(`--port ${port + 1}`);
  }, 30_000);
});

describe("what the CLIs report", () => {
  test("only a plan of the user counts as signed in", () => {
    const own = { loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty" };
    expect(claude.accountState(own)).toBe("connected");
    expect(claude.accountState({ ...own, apiKeySource: "ANTHROPIC_API_KEY" })).toBe("otherAuth");
    expect(claude.accountState({ loggedIn: false })).toBe("signedOut");
    expect(claude.accountState(null)).toBe("unavailable");
    expect(codex.accountState({ type: "chatgpt" })).toBe("connected");
    expect(codex.accountState({ type: "apiKey" })).toBe("otherAuth");
    expect(codex.accountState(null)).toBe("signedOut");
  });

  test("the default entry of Claude Code marks one model", () => {
    const models = claude.readModels([
      { value: "default", resolvedModel: "claude-opus-5-6" },
      { value: "opus", resolvedModel: "claude-opus-5-6", supportedEffortLevels: ["low"] },
      { value: "opus-again", resolvedModel: "claude-opus-5-6" },
    ]);
    expect(models.map(({ id, isDefault }) => [id, isDefault])).toEqual([
      ["opus", true],
      ["opus-again", false],
    ]);
  });

  test("usage counts the whole prompt and only the cost of this reply", () => {
    const result = {
      usage: { input_tokens: 5, cache_creation_input_tokens: 10, cache_read_input_tokens: 85, output_tokens: 20 },
      total_cost_usd: 3,
    };
    expect(claude.readUsage(result, false)).toMatchObject({ inputTokens: 100, cachedTokens: 85, costUsd: 3 });
    expect(claude.readUsage(result, true).costUsd).toBeNull();
    const since = { model_usage_since_last_result: { opus: { costUSD: 1 }, haiku: { costUSD: 0.5 } } };
    expect(claude.readUsage({ ...result, ...since }, true).costUsd).toBe(1.5);
  });

  test("limits of Codex start with the general one", () => {
    const general = { limitId: "codex", primary: { usedPercent: 10, windowDurationMins: 300, resetsAt: 5 } };
    const extra = { limitId: "x", limitName: "Astra", secondary: { usedPercent: 1, windowDurationMins: 10_080 } };
    const limits = codex.readLimits({ rateLimits: general, rateLimitsByLimitId: { x: extra, codex: general } });
    expect(limits.map(({ label }) => label)).toEqual(["5 hours", "Weekly · Astra"]);
  });

  test("errors in JSON become readable", () => {
    expect(codex.readable('{"error":{"message":"Too long"}}')).toBe("Too long");
    expect(codex.readable("Plain")).toBe("Plain");
  });

  test("the newest of several installs wins", () => {
    const item = (item: string, ...version: number[]) => ({ item, version });
    expect(newest([item("a", 0, 99, 1), item("b", 0, 160, 0), item("broken")])).toBe("b");
    expect(newest([item("first", 1, 0, 0), item("second", 1, 0, 0)])).toBe("first");
  });
});
