import { createHash } from "node:crypto";
import { describe, expect, mock, test } from "bun:test";
import { localProof, randomProof, type AccountSettings } from "@asc/contracts";
import {
  BridgeFailure,
  createBridge,
  type BridgeState,
  type PagePort,
} from "../features/Dashboard/web/bridge";
import { follow, keepFor, localCommand, openLocal } from "../features/Dashboard/web/local";
import { NODE_PAGE, nodeDownload } from "../utils/node-download";
import { computer } from "../features/Dashboard/web/setup";
import { createSettingsSync, startTheme } from "../features/Dashboard/web/settings";
import { createTauri } from "../features/Dashboard/web/tauri";
import {
  RELEASES_PAGE,
  extensionDownload,
  extensionStore,
  newestPackage,
} from "../utils/extension-download";

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

function fakePort() {
  let message: (value: unknown) => void = () => {};
  let disconnect: () => void = () => {};
  const sent: unknown[] = [];
  const port: PagePort = {
    postMessage: (value) => void sent.push(value),
    disconnect: () => {},
    onMessage: { addListener: (listener) => void (message = listener) },
    onDisconnect: { addListener: (listener) => void (disconnect = listener) },
  };
  return {
    port,
    sent,
    receive: (value: unknown) => message(value),
    drop: () => disconnect(),
    reply: (id: number, value: unknown) =>
      message({ type: "part", id, text: JSON.stringify(value), last: true }),
  };
}

async function setup() {
  const ports: ReturnType<typeof fakePort>[] = [];
  const states: BridgeState[] = [];
  const emit = mock((event: string, payload: unknown) => void [event, payload]);
  const bridge = createBridge({
    open: async () => {
      ports.push(fakePort());
      return ports.at(-1)!.port;
    },
    changed: (state) => void states.push(state),
    emit,
  });
  void bridge.connect();
  await settled();
  return { bridge, ports, states, emit };
}
const ready = { type: "ready", version: "0.3.1" };

describe("dashboard bridge", () => {
  test("reads wait for the connection and changes do not", async () => {
    const { bridge, ports } = await setup();
    const snapshot = bridge.invoke("snapshot");
    await expect(bridge.invoke("delete_thread", { id: "x" })).rejects.toBe(
      "Codex and Claude Code are not connected.",
    );
    expect(ports[0].sent).toEqual([{ launch: false }]);
    ports[0].receive(ready);
    expect(ports[0].sent[1]).toEqual({ id: 1, command: "snapshot" });
    ports[0].reply(1, { ok: true, result: { threads: [] } });
    expect(await snapshot).toEqual({ threads: [] });
  });

  test("joins the parts of a reply, also when an event comes between them", async () => {
    const { bridge, ports, emit } = await setup();
    ports[0].receive(ready);
    const image = bridge.invoke("read_image", { id: "x" });
    ports[0].receive({ type: "part", id: 1, text: '{"ok":true,"res', last: false });
    ports[0].reply(0, { event: "asc:delta", payload: "Hi" });
    ports[0].receive({ type: "part", id: 1, text: 'ult":"data:"}', last: true });
    expect(await image).toBe("data:");
    expect(emit.mock.calls).toEqual([["asc:delta", "Hi"]]);
  });

  test("passes on the error of a command", async () => {
    const { bridge, ports } = await setup();
    ports[0].receive(ready);
    const call = bridge.invoke("read_thread", { id: "x" });
    ports[0].reply(1, { ok: false, error: "Conversation not found." });
    await expect(call).rejects.toBe("Conversation not found.");
  });

  test("names the reason when the app cannot be reached", async () => {
    for (const [message, state] of [
      [{ type: "closed" }, "closed"],
      [{ type: "refused", code: "DASHBOARD_OFF" }, "DASHBOARD_OFF"],
      [{ type: "refused", code: "FROM_THE_FUTURE" }, "SERVICE_UNAVAILABLE"],
      [{ type: "error", message: "Update Asc Desktop." }, "old-desktop"],
    ] as const) {
      const { bridge, ports } = await setup();
      ports[0].receive(message);
      ports[0].drop();
      expect(bridge.state()).toBe(state);
    }
    const silent = await setup();
    silent.ports[0].drop();
    expect(silent.bridge.state()).toBe("old-extension");
  });

  test("starts the app only when asked", async () => {
    const { bridge, ports } = await setup();
    ports[0].receive({ type: "closed" });
    await bridge.connect(true);
    expect(ports[1].sent).toEqual([{ launch: true }]);
  });

  test("connects again after a restart, without repeating a message", async () => {
    const { bridge, ports, emit } = await setup();
    ports[0].receive(ready);
    const message = bridge.invoke("send_message", { request: {} });
    ports[0].drop();
    await expect(message).rejects.toBe(
      "The connection to your computer was lost.",
    );
    await new Promise((resolve) => setTimeout(resolve, 1100));
    ports[1].receive(ready);
    expect(ports[1].sent).toEqual([{ launch: false }]);
    expect(emit).toHaveBeenCalledWith("asc:conversations-changed", null);
  });

  test("does not connect again after the user turned it off", async () => {
    const { bridge, ports } = await setup();
    ports[0].receive(ready);
    ports[0].receive({ type: "refused", code: "DASHBOARD_OFF" });
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(ports).toHaveLength(1);
    expect(bridge.state()).toBe("DASHBOARD_OFF");
  });

  test("reports a browser without the extension", async () => {
    const bridge = createBridge({
      open: async () => {
        throw new BridgeFailure("no-extension");
      },
      changed: () => {},
      emit: () => {},
    });
    await bridge.connect();
    expect(bridge.state()).toBe("no-extension");
  });
});

describe("the connector in the terminal", () => {
  const address = { port: 47614, token: randomProof() };
  /** Storage that begins with a saved connection. */
  function storage(saved?: string) {
    const kept = new Map(saved ? [["local", saved]] : []);
    const storage = {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    } as unknown as Storage;
    return { kept, storage };
  }
  /** What the connector says after the greeting of the page. */
  async function prove(hello: unknown, { port, token } = address) {
    const nonce = randomProof();
    const nonces: [string, string] = [(hello as { nonce: string }).nonce, nonce];
    return {
      challenge: { nonce, proof: await localProof("connector", { port, token }, nonces) },
      expected: await localProof("caller", { port, token }, nonces),
    };
  }
  function make() {
    const sent: unknown[] = [];
    const socket = {
      send: (text: string) => void sent.push(JSON.parse(text)),
      close: mock(() => socket.onclose({ code: 1005 })),
      onopen: () => {},
      onmessage: (event: { data: string }) => void event,
      onclose: (event: { code: number }) => void event,
    };
    const connect = mock((url: string) => (void url, socket as unknown as WebSocket));
    const say = (value: unknown) => socket.onmessage({ data: JSON.stringify(value) });
    return { port: openLocal(address, connect), sent, socket, connect, say };
  }

  test("connects the chat without the extension", async () => {
    const { port, sent, socket, connect, say } = make();
    expect(connect.mock.calls).toEqual([["ws://127.0.0.1:47614"]]);
    socket.onopen();
    expect(sent).toEqual([{ nonce: expect.any(String) }]);
    const { challenge, expected } = await prove(sent[0]);
    say(challenge);
    while (sent.length < 2) await Bun.sleep(1);
    expect(sent[1]).toEqual({ proof: expected });
    expect(JSON.stringify(sent)).not.toContain(address.token);
    say(ready);
    const states: BridgeState[] = [];
    const bridge = createBridge({
      open: async () => (await port)!,
      changed: (state) => void states.push(state),
      emit: () => {},
    });
    await bridge.connect();
    expect(states).toEqual(["connecting", "connected"]);
    const snapshot = bridge.invoke("snapshot");
    expect(sent.slice(2)).toEqual([{ id: 1, command: "snapshot" }]);
    say({ type: "part", id: 1, text: '{"ok":true,"result":5}', last: true });
    expect(await snapshot).toBe(5);
    socket.onclose({ code: 1006 });
    expect(bridge.state()).toBe("DESKTOP_UNAVAILABLE");
  });

  test("gives way to the extension when nothing or something else answers", async () => {
    const closed = make();
    closed.socket.onclose({ code: 1006 });
    expect(await closed.port).toBeUndefined();
    const other = make();
    other.say({ hello: "I am another program" });
    expect(await other.port).toBeUndefined();
    expect(other.socket.close).toHaveBeenCalled();
  });

  test("says nothing to a program that only has the port", async () => {
    const lies = [
      async () => ready,
      async () => ({ nonce: randomProof(), proof: randomProof() }),
      async (hello: unknown) => (await prove(hello, { ...address, token: randomProof() })).challenge,
      // Passed on from the connector on another port.
      async (hello: unknown) => (await prove(hello, { ...address, port: 47615 })).challenge,
    ];
    for (const lie of lies) {
      const { port, sent, socket, say } = make();
      socket.onopen();
      say(await lie(sent[0]));
      expect(await port).toBeUndefined();
      expect(socket.close).toHaveBeenCalled();
      expect(sent).toEqual([{ nonce: expect.any(String) }]);
    }
    // Messages must not overtake the proof.
    const { port, sent, socket, say } = make();
    socket.onopen();
    say((await prove(sent[0])).challenge);
    say(ready);
    expect(await port).toBeUndefined();
  });

  test("a link needs an answer, unless it has the saved token", async () => {
    const value = `${address.port}.${address.token}`;
    const stranger = { port: 5000, token: randomProof() };
    const says = (answer: boolean) => mock(async (replaces: boolean) => (void replaces, answer));

    const first = storage();
    const no = says(false);
    expect(await follow(address, no, first.storage)).toBe(false);
    expect([no.mock.calls, first.kept.size]).toEqual([[[false]], 0]);
    expect(await follow(address, says(true), first.storage)).toBe(true);
    expect(first.kept.get("local")).toBe(value);

    const { kept, storage: used } = storage(value);
    keepFor("one", used);
    expect(await follow(stranger, no, used)).toBe(false);
    expect(no.mock.calls.at(-1)).toEqual([true]);
    expect([...kept.values()]).toEqual([value, "one"]);

    const never = says(true);
    expect(await follow(address, never, used)).toBe(false);
    expect(await follow({ ...address, port: 47615 }, never, used)).toBe(true);
    expect(never).not.toHaveBeenCalled();
    expect([...kept.values()]).toEqual([`47615.${address.token}`, "one"]);

    // The new connection belongs to the account that uses it next.
    expect(await follow(stranger, never, used)).toBe(true);
    expect([...kept.values()]).toEqual([`5000.${stranger.token}`]);
  });

  test("forgets the computer when another account signs in", () => {
    const { kept, storage: used } = storage(`${address.port}.${address.token}`);
    keepFor("one", used);
    keepFor("one", used);
    expect([...kept.keys()]).toEqual(["local", "localOwner"]);
    keepFor("two", used);
    expect(kept.size).toBe(0);
    keepFor("two", used);
    expect(kept.size).toBe(0);
  });

  test("explains the terminal of each system", () => {
    const on = (system: string) => computer(`Mozilla/5.0 (${system}) AppleWebKit/537.36 Chrome/159.0.0.0`);
    expect(on("Windows NT 10.0; Win64; x64")).toMatchObject({ system: "windows", terminal: "PowerShell", paste: ["Ctrl", "V"] });
    expect(on("Macintosh; Intel Mac OS X 10_15_7")).toMatchObject({ system: "mac", terminal: "Terminal", paste: ["⌘", "V"] });
    expect(on("X11; Linux x86_64")).toMatchObject({ system: "linux", paste: ["Ctrl", "Shift", "V"] });
    expect(on("Windows NT 10.0; Win64; x64").claude).toBe("irm https://claude.ai/install.ps1 | iex");
    expect(on("Macintosh; Intel Mac OS X 10_15_7").codex).toBe("curl -fsSL https://chatgpt.com/codex/install.sh | sh");
    expect(on("X11; Linux x86_64").install).toBeUndefined();
  });

  test("the command survives the quotes of every shell", () => {
    const command = localCommand("https://asc.example", "0".repeat(64));
    expect(command).toStartWith(`node -e "fetch('https://asc.example/local.js')`);
    expect(command).toEndWith(" https://asc.example");
    expect(command).not.toMatch(/[$`!%\\]/);
    expect(command.match(/"/g)).toHaveLength(2);
  });

  test("the command runs only the file it was made for", async () => {
    const script = "console.log('ran', process.argv[1])";
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(script) });
    const origin = `http://127.0.0.1:${server.port}`;
    const run = async (hash: string) => {
      // The part between the double quotes is what the shell gives to Node.js.
      const [, code] = localCommand(origin, hash).split('"');
      const shell = Bun.spawn(["node", "-e", code!, origin], { stdout: "pipe", stderr: "pipe" });
      return (await Promise.all([new Response(shell.stdout).text(), new Response(shell.stderr).text()])).map((text) => text.trim());
    };
    const hash = createHash("sha256").update(script).digest("hex");
    expect(await run(hash)).toEqual([`ran ${origin}`, ""]);
    expect(await run("0".repeat(64))).toEqual(["", "Asc has a new version. Reload the page and copy the command again."]);
    server.stop(true);
  });
});

describe("the browser in place of Tauri", () => {
  const make = (settings = false, picture: string | null = null) => {
    const invoke = mock(async () => ({ canDictate: true, threads: [] }) as unknown);
    const openLink = mock((url: string) => void url);
    return { invoke, openLink, api: createTauri(invoke, { openLink, settings, picture: () => picture, email: async () => "web@example.com" }).api };
  };

  test("sends only the commands of the dashboard to the computer", async () => {
    const { invoke, api } = make();
    for (const command of ["install_cli", "asc_sign_in", "asc_sign_out", "set_shortcut"])
      await expect(api.core.invoke(command)).rejects.toBeString();
    expect(invoke).not.toHaveBeenCalled();
    expect(await api.core.invoke("snapshot")).toEqual({
      canDictate: false,
      canHold: false,
      glass: false,
      threads: [],
    });
  });

  test("the picture of this browser wins over the icon of the app", async () => {
    const snapshot = async () => ({ data: { settings: { appIcon: "coast" } } });
    for (const [picture, shown] of [["sakura", "sakura"], [null, "coast"]] as const) {
      const { invoke, api } = make(false, picture);
      invoke.mockImplementation(snapshot);
      expect(await api.core.invoke("snapshot")).toMatchObject({ data: { settings: { appIcon: shown } } });
      invoke.mockClear();
      expect(await api.core.invoke("set_app_icon", { icon: "aurora" })).toBe("aurora");
      expect(invoke).not.toHaveBeenCalled();
    }
  });

  test("shows the website account and leaves the one in the app alone", async () => {
    const { invoke, api } = make();
    expect(await api.core.invoke("asc_account")).toEqual({
      state: "connected",
      email: "web@example.com",
    });
    expect(invoke).not.toHaveBeenCalled();
  });

  test("leaves updates to the window of Asc Desktop", async () => {
    const { invoke, api } = make();
    expect(await api.core.invoke("update_status")).toEqual({ state: "unknown" });
    await api.core.invoke("note_draft", { unsent: true });
    await expect(api.core.invoke("install_update", { discard: true })).rejects.toBeString();
    expect(invoke).not.toHaveBeenCalled();
  });

  test("leaves notifications to Asc Desktop", async () => {
    const { invoke, api } = make();
    await api.core.invoke("view_thread", { thread: null });
    expect(await api.core.invoke("notification_permission")).toBe("allowed");
    await expect(
      api.core.invoke("set_notifications", { choice: { replies: false, questions: false } }),
    ).rejects.toBeString();
    expect(invoke).not.toHaveBeenCalled();
  });

  test("opens web links only", async () => {
    const { openLink, api } = make();
    await expect(
      api.core.invoke("open_link", { url: "javascript:alert(1)" }),
    ).rejects.toBeString();
    await api.core.invoke("open_link", { url: "https://example.com" });
    expect(openLink.mock.calls).toEqual([["https://example.com"]]);
  });

  test("opens the account once from its old address", async () => {
    const { api } = make(true);
    expect(await api.core.invoke("take_handoff")).toEqual({ settings: "account" });
    expect(await api.core.invoke("take_handoff")).toBeNull();
  });
});

describe("the theme that comes with the page", () => {
  test("is there from the start, but gives way to a later choice", () => {
    const saved = new Map<string, string>();
    const storage = {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
    };
    startTheme("", storage);
    expect(saved.size).toBe(0);
    startTheme("sakura", storage);
    expect(saved.get("theme")).toBe("sakura");
    // Asc Desktop has another account.
    saved.set("theme", "dark");
    startTheme("sakura", storage);
    expect(saved.get("theme")).toBe("dark");
    startTheme("coast", storage);
    expect(saved.get("theme")).toBe("coast");
  });
});

describe("settings of the account", () => {
  const model = { model: "gpt-6.1-sol", effort: "high" };
  /** An app and an account, each with its own settings. */
  function make(stored: AccountSettings, app?: { signedIn?: boolean; values: AccountSettings }) {
    let there = !!app;
    const account = mock(async (change?: AccountSettings) => {
      Object.assign(stored, change);
      return { ...stored };
    });
    const show = mock((values: AccountSettings) => void values);
    const pending = new Set<string>();
    const snapshot = () => ({
      accountSyncs: !!app!.signedIn,
      data: { settings: { synced: { values: { ...app!.values }, pending: [...pending] } } },
    });
    const invoke = mock(async (command: string, args?: Record<string, unknown>) => {
      if (command === "snapshot") return snapshot();
      Object.assign(app!.values, args!.values);
      if (command === "save_settings") Object.keys(args!.values!).forEach((key) => pending.add(key));
      else pending.clear();
      return snapshot().data.settings.synced;
    });
    const sync = createSettingsSync({ invoke, connected: () => there, account, show });
    const arrive = (values: AccountSettings) => {
      app = { values };
      there = true;
      sync.appArrived();
    };
    return { sync, account, show, invoke, arrive, app };
  }

  test("work without Asc Desktop", async () => {
    const stored: AccountSettings = { "model:codex": model, theme: "dark" };
    const { sync, show, invoke } = make(stored);
    sync.appMissing();
    await sync.settled();
    expect(show.mock.calls).toEqual([[{ "model:codex": model, theme: "dark" }]]);
    await sync.invoke("save_settings", { values: { theme: "light" }, adopted: false });
    expect(stored.theme).toBe("light");
    expect(invoke).not.toHaveBeenCalled();
    // Each return to the page tries to connect, but must not read the account again.
    sync.appMissing();
    await sync.settled();
    expect(show).toHaveBeenCalledTimes(1);
  });

  test("a choice from an earlier visit fills only what the account lacks", async () => {
    const stored: AccountSettings = { theme: "dark" };
    const { sync, account } = make(stored);
    await sync.invoke("save_settings", { values: { theme: "light" }, adopted: true });
    expect(account.mock.calls).toEqual([[]]);
    await sync.invoke("save_settings", { values: { suggestions: false }, adopted: true });
    expect(stored).toEqual({ theme: "dark", suggestions: false });
  });

  test("a slow first read does not undo a new choice", async () => {
    const { sync, show, account } = make({ theme: "dark" });
    account.mockImplementationOnce(async () => ({ theme: "dark" }));
    sync.appMissing();
    await sync.invoke("save_settings", { values: { theme: "light" }, adopted: false });
    await sync.settled();
    expect(show.mock.calls).toEqual([[{ theme: "light" }]]);
  });

  test("the app gets what changed while it was closed", async () => {
    const stored: AccountSettings = {};
    const { sync, arrive, invoke } = make(stored);
    await sync.invoke("save_settings", { values: { theme: "light" }, adopted: false });
    arrive({ theme: "dark" });
    await sync.settled();
    expect(invoke.mock.calls).toEqual([
      ["save_settings", { values: { theme: "light" }, adopted: false }],
    ]);
    await sync.invoke("snapshot");
    await sync.settled();
    expect(stored).toEqual({ theme: "light" });
  });

  test("a signed-out app and the account learn what is new in the other", async () => {
    const { sync, app, invoke } = make(
      { "model:codex": model, theme: "dark" },
      { values: { theme: "light", suggestions: false } },
    );
    await sync.invoke("snapshot");
    await sync.settled();
    // The theme did not change here since the last exchange, so the account's wins.
    expect(app!.values).toEqual({ "model:codex": model, theme: "dark", suggestions: false });
    expect(invoke).toHaveBeenLastCalledWith("merge_settings", {
      values: app!.values,
      sent: { suggestions: false },
    });
  });

  test("a change in the dashboard reaches the account", async () => {
    const stored: AccountSettings = { "model:codex": model };
    const { sync } = make(stored, { values: { "model:codex": model } });
    await sync.invoke("snapshot");
    await sync.invoke("save_settings", { values: { "model:codex": null }, adopted: false });
    await sync.settled();
    expect(stored).toEqual({ "model:codex": null });
  });

  test("are left to an app with its own account, until it signs out", async () => {
    const app = { signedIn: true, values: { theme: "light" } };
    const { sync, account } = make({}, app);
    await sync.invoke("snapshot");
    await sync.invoke("save_settings", { values: { theme: "dark" }, adopted: false });
    await sync.settled();
    expect(account).not.toHaveBeenCalled();
    app.signedIn = false;
    await sync.invoke("snapshot");
    await sync.settled();
    expect(account).toHaveBeenCalled();
  });

  test("a failed exchange does not stop the next one", async () => {
    const stored: AccountSettings = {};
    const { sync, account } = make(stored, { values: { theme: "dark" } });
    account.mockImplementationOnce(async () => {
      throw new Error("offline");
    });
    await sync.invoke("snapshot");
    await sync.invoke("save_settings", { values: { theme: "light" }, adopted: false });
    await sync.settled();
    expect(stored).toEqual({ theme: "light" });
  });
});

describe("the download of the extension", () => {
  const release = (tag: string, ...names: string[]) => ({
    assets: names.map((name) => ({ name, browser_download_url: `${RELEASES_PAGE}/download/${tag}/${name}` })),
  });
  const answer = (body: unknown, status = 200) =>
    (async () => Response.json(body, { status })) as unknown as typeof fetch;

  test("is the newest package for hosted Asc", () => {
    const old = release("v2", "asc-extension-local.zip", "asc-extension.zip");
    expect(
      newestPackage([
        { ...release("v4", "asc-extension.zip"), draft: true },
        release("v3", "asc-extension-local.zip"),
        old,
        release("v1", "asc-extension.zip"),
      ]),
    ).toBe(`${RELEASES_PAGE}/download/v2/asc-extension.zip`);
    expect(
      newestPackage([{ assets: [{ name: "asc-extension.zip", browser_download_url: "https://example.com/x.zip" }] }]),
    ).toBeUndefined();
  });

  test("falls back to the page with all files", async () => {
    const offline = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    for (const load of [answer([]), answer({ message: "rate limit" }, 403), answer({}), offline])
      expect(await extensionDownload(load)).toBe(RELEASES_PAGE);
    expect(await extensionDownload(answer([release("v1", "asc-extension.zip")]))).toEndWith("/v1/asc-extension.zip");
  });

  test("uses only an address of the Chrome Web Store as the store", () => {
    const page = "https://chromewebstore.google.com/detail/asc/gcmebpjgfidbjbfoonndogehpaojbnmj";
    expect(extensionStore(page)).toBe(page);
    for (const address of ["", "https://example.com/", "https://chromewebstore.google.com.example.com/x", `${page}"><script>`])
      expect(extensionStore(address)).toBe("");
  });
});

describe("the download of Node.js", () => {
  const answer = (body: unknown, status = 200) =>
    (async () => Response.json(body, { status })) as unknown as typeof fetch;
  const files = ["osx-x64-pkg", "win-x64-msi"];
  const releases = answer([
    { version: "v27.1.0", lts: false, files },
    { version: "v26.15.1", lts: "Lithium", files },
    { version: "v24.1.0", lts: "Krypton", files },
  ]);

  test("is the installer of the newest long-term version", async () => {
    expect(await nodeDownload("mac", releases)).toBe("https://nodejs.org/dist/v26.15.1/node-v26.15.1.pkg");
    expect(await nodeDownload("windows", releases)).toBe("https://nodejs.org/dist/v26.15.1/node-v26.15.1-x64.msi");
  });

  test("falls back to the page of Node.js", async () => {
    for (const system of ["linux", "other", null]) expect(await nodeDownload(system, releases)).toBe(NODE_PAGE);
    const strange = [{ version: "v1/../../x", lts: "X", files }];
    for (const load of [answer([]), answer({}), answer([], 500), answer(strange)])
      expect(await nodeDownload("mac", load)).toBe(NODE_PAGE);
  });
});
