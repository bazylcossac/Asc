import { describe, expect, mock, test } from "bun:test";
import {
  DEFAULT_PREFERENCES,
  RPC,
  RPC_ERRORS,
  parsePreferences,
  parseDesktopQuestion,
  parseRpcRequest,
  sameShortcut,
} from "@asc/contracts";
import { createDesktop, type MessagePort } from "../src/background/desktop";
import {
  createMessageRouter,
  type MessageSender,
  type RouterDependencies,
} from "../src/background/router";
import manifest from "../public/manifest.json";

function fakePort() {
  const messages: ((message: unknown) => void)[] = [];
  const disconnects: (() => void)[] = [];
  const port = {
    postMessage: mock((message: unknown) => void message),
    disconnect: mock(() => {}),
    onMessage: { addListener: (listener) => void messages.push(listener) },
    onDisconnect: { addListener: (listener) => void disconnects.push(listener) },
  } satisfies MessagePort;
  return {
    port,
    receive: (message: unknown) => messages.forEach((listen) => listen(message)),
    drop: () => disconnects.forEach((listen) => listen()),
  };
}

const question = {
  conversationId: crypto.randomUUID(),
  provider: "codex",
  text: "What is this?",
  image: "data:image/png;base64,aW1hZ2U=",
};

function setup({ enabled = true, granted = true, error = "" } = {}) {
  const page = fakePort();
  const native = fakePort();
  const connect = mock(() => native.port);
  const desktop = createDesktop({
    enabled: async () => enabled,
    connect: () => (granted ? connect : undefined),
    lastError: () => error,
    statusTimeoutMs: 20,
  });
  return { page, native, connect, desktop };
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("desktop bridge", () => {
  test("streams an answer and closes both ports", async () => {
    const { page, native, desktop } = setup();
    desktop.answer(page.port);
    page.receive(question);
    await settled();
    expect(native.port.postMessage).toHaveBeenCalledWith({
      protocolVersion: 1,
      type: "ask",
      question,
    });
    native.receive({ type: "delta", text: "A " });
    expect(native.port.disconnect).not.toHaveBeenCalled();
    native.receive({ type: "done", text: "A cat" });
    expect(page.port.postMessage.mock.calls.map(([event]) => event)).toEqual([
      { type: "delta", text: "A " },
      { type: "done", text: "A cat" },
    ]);
    expect(native.port.disconnect).toHaveBeenCalledTimes(1);
    expect(page.port.disconnect).toHaveBeenCalledTimes(1);
  });

  test("never starts the host while the switch is off", async () => {
    const { page, connect, desktop } = setup({ enabled: false });
    desktop.answer(page.port);
    page.receive(question);
    await settled();
    expect(connect).not.toHaveBeenCalled();
    expect(page.port.postMessage).toHaveBeenCalledWith({
      type: "error",
      message: RPC_ERRORS.FORBIDDEN,
    });
    expect(desktop.status()).rejects.toMatchObject({
      code: "DESKTOP_UNAVAILABLE",
    });
  });

  test("asks to wait while the running worker predates the permission", async () => {
    const { page, desktop } = setup({ granted: false });
    desktop.answer(page.port);
    page.receive(question);
    await settled();
    expect(page.port.postMessage).toHaveBeenCalledWith({
      type: "error",
      message: RPC_ERRORS.DESKTOP_PENDING,
    });
    expect(desktop.status()).rejects.toMatchObject({ code: "DESKTOP_PENDING" });
  });

  test("closing the page port cancels the desktop answer, even before it starts", async () => {
    const running = setup();
    running.desktop.answer(running.page.port);
    running.page.receive(question);
    await settled();
    running.page.drop();
    expect(running.native.port.disconnect).toHaveBeenCalledTimes(1);

    const early = setup();
    early.desktop.answer(early.page.port);
    early.page.receive(question);
    early.page.drop();
    await settled();
    expect(early.connect).not.toHaveBeenCalled();
  });

  test("tells a missing host apart from one that stopped", async () => {
    for (const [error, code] of [
      ["Specified native messaging host not found.", "DESKTOP_NOT_INSTALLED"],
      ["Native host has exited.", "DESKTOP_UNAVAILABLE"],
    ] as const) {
      const { native, desktop } = setup({ error });
      const status = desktop.status();
      await settled();
      native.drop();
      expect(status).rejects.toMatchObject({ code });
    }
  });

  test("status has a deadline and rejects unexpected replies", async () => {
    const silent = setup();
    expect(silent.desktop.status()).rejects.toMatchObject({
      code: "DESKTOP_UNAVAILABLE",
    });
    const odd = setup();
    const status = odd.desktop.status();
    await settled();
    odd.native.receive({ running: "yes" });
    expect(status).rejects.toMatchObject({ code: "DESKTOP_UNAVAILABLE" });
  });

  test("accepts only local providers and one PNG or JPEG", () => {
    expect(parseDesktopQuestion(question)).toBeDefined();
    for (const change of [
      { provider: "asc" },
      { conversationId: "1" },
      { text: " " },
      { image: "data:image/webp;base64,aW1hZ2U=" },
      { model: "--flag" },
    ])
      expect(parseDesktopQuestion({ ...question, ...change })).toBeUndefined();
  });
});

describe("preferences", () => {
  const extensionId = "a".repeat(32);
  const overlay: MessageSender = {
    id: extensionId,
    url: `chrome-extension://${extensionId}/overlay.html`,
    frameId: 4,
    documentId: "document",
    tab: { id: 1, windowId: 2 },
  };
  const privatePage: MessageSender = {
    id: extensionId,
    url: `chrome-extension://${extensionId}/connect.html`,
    tab: { id: 3 },
    frameId: 0,
  };
  const request = (payload: unknown) => ({
    protocolVersion: 1,
    requestId: crypto.randomUUID(),
    type: RPC.SET_PREFERENCES,
    payload,
  });

  test("only the private extension page can turn the bridge on", async () => {
    const setPreferences = mock(async () => ({
      desktop: true,
      dashboard: false,
      provider: "codex" as const,
    }));
    const router = createMessageRouter(
      { extensionId, webOrigin: "https://asc.example", version: "1.0" },
      { ready: Promise.resolve(), setPreferences } as unknown as RouterDependencies,
    );
    expect(
      await router.internal(request({ desktop: true }), overlay),
    ).toMatchObject({ ok: false, error: "FORBIDDEN" });
    expect(
      await router.internal(request({ dashboard: true }), overlay),
    ).toMatchObject({ ok: false, error: "FORBIDDEN" });
    expect(setPreferences).not.toHaveBeenCalled();
    expect(
      await router.internal(request({ provider: "codex" }), overlay),
    ).toMatchObject({ ok: true });
    expect(
      await router.internal(request({ desktop: true }), privatePage),
    ).toMatchObject({ ok: true });
  });

  test("default to the browser-only service", () => {
    expect(DEFAULT_PREFERENCES).toEqual({
      desktop: false,
      dashboard: false,
      provider: "asc",
    });
    expect(parsePreferences({ desktop: true, provider: "codex" })).toEqual({
      desktop: true,
      dashboard: false,
      provider: "codex",
    });
    expect(
      parsePreferences({ desktop: false, dashboard: true, provider: "asc" }),
    ).toBeUndefined();
    expect(
      parsePreferences({ desktop: false, provider: "codex" }),
    ).toBeUndefined();
    expect(parseRpcRequest(request({ provider: "other" }))).toBeUndefined();
  });
});

describe("shortcuts", () => {
  test("recognizes the same keys in Tauri and Chrome notation", () => {
    expect(sameShortcut("CommandOrControl+Shift+9", "Ctrl+Shift+9", false)).toBe(true);
    expect(sameShortcut("CommandOrControl+Shift+9", "⇧⌘9", true)).toBe(true);
    expect(sameShortcut("Alt+KeyV", "Alt+V", false)).toBe(true);
    expect(sameShortcut("Alt+V", "⌥V", true)).toBe(true);
    expect(sameShortcut("CommandOrControl+Shift+9", "⌃⇧9", true)).toBe(false);
    expect(sameShortcut("Alt+V", "Alt+Shift+V", false)).toBe(false);
    expect(sameShortcut(undefined, "", false)).toBe(false);
  });

  test("defaults differ from each other and from the desktop default", () => {
    const keys = Object.values(manifest.commands).map(
      (command) => command.suggested_key.default,
    );
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys)
      expect(sameShortcut("CommandOrControl+Shift+9", key, false)).toBe(false);
  });

  test("native messaging stays optional", () => {
    expect(manifest.permissions).not.toContain("nativeMessaging");
    expect(manifest.optional_permissions).toEqual(["nativeMessaging"]);
  });
});
