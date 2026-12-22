import { describe, expect, mock, test } from "bun:test";
import { hashProof, randomProof } from "@asc/contracts";
import { createTabPairing, type TabPairingAttempt, type TabPairingDependencies } from "../src/background/tab-pairing";
import type { MessageSender } from "../src/background/router";

const origin = "https://asc.example";
const redirectUri = `https://${"a".repeat(32)}.chromiumapp.org/callback`;

function fixture() {
  let stored: unknown;
  let clock = Date.now();
  let nextTab = 10;
  const deps: TabPairingDependencies = {
    webOrigin: origin, redirectUri,
    read: async () => structuredClone(stored),
    write: mock(async (value) => { stored = structuredClone(value); }),
    clear: mock(async () => { stored = undefined; }),
    createTab: mock(async () => nextTab++),
    navigateTab: mock(async () => {}),
    closeTab: mock(async () => {}),
    complete: mock(async () => { expect(stored).toBeUndefined(); }),
    busy: () => false,
    now: () => clock,
  };
  return {
    deps,
    flow: createTabPairing(deps),
    stored: () => stored as TabPairingAttempt | undefined,
    setStored: (value: unknown) => { stored = value; },
    advance: (ms: number) => { clock += ms; },
    sender: (): MessageSender => ({ url: origin + "/connect", origin, frameId: 0, tab: { id: (stored as TabPairingAttempt)?.tabId, url: origin + "/connect" } }),
    callback: () => `${redirectUri}?state=${(stored as TabPairingAttempt)?.state}&code=${randomProof()}`,
  };
}

describe("durable authorization in an ordinary tab", () => {
  test("binds before navigation and keeps the verifier out of the website URL and RPC result", async () => {
    const f = fixture();
    f.deps.navigateTab = mock(async (tabId, url) => {
      const stored = f.stored()!;
      expect(stored.tabId).toBe(tabId);
      const request = new URL(url);
      expect(request.origin + request.pathname).toBe(origin + "/connect");
      expect(request.searchParams.get("transport")).toBe("tab");
      expect(request.searchParams.get("state")).toBe(stored.state);
      expect(request.searchParams.get("redirectUri")).toBe(redirectUri);
      expect(request.searchParams.get("codeChallenge")).toBe(await hashProof(stored.verifier));
      expect(url).not.toContain(stored.verifier);
    });
    expect(await f.flow.start()).toEqual({ opened: true });
    expect(f.deps.navigateTab).toHaveBeenCalledTimes(1);
  });

  test("can finish after a worker restart and consumes the attempt before exchanging", async () => {
    const f = fixture();
    await f.flow.start();
    const current = f.stored()!;
    const callback = f.callback();
    const sender = f.sender();
    const restarted = createTabPairing(f.deps);
    expect(await restarted.hasPending()).toBe(true);
    await restarted.complete(callback, sender);
    expect(f.deps.complete).toHaveBeenCalledWith(callback, current.verifier, current.state);
    expect(f.stored()).toBeUndefined();
    expect(await restarted.hasPending()).toBe(false);
    await expect(restarted.complete(callback, sender)).rejects.toMatchObject({ code: "CALLBACK_REJECTED" });
    expect(f.deps.complete).toHaveBeenCalledTimes(1);
  });

  test("rejects foreign pages, other tabs, frames, state and callback substitution without consuming a valid attempt", async () => {
    const f = fixture();
    await f.flow.start();
    const sender = f.sender();
    for (const invalid of [
      { ...sender, url: "https://evil.example/connect", origin: "https://evil.example" },
      { ...sender, url: origin + "/other" },
      { ...sender, tab: { ...sender.tab, id: 99 } },
      { ...sender, frameId: 1 },
      { ...sender, id: "a".repeat(32) },
    ]) await expect(f.flow.complete(f.callback(), invalid)).rejects.toMatchObject({ code: "CALLBACK_REJECTED" });
    for (const callback of [
      `${redirectUri}?state=${randomProof()}&code=${randomProof()}`,
      `https://evil.example/callback?state=${f.stored()!.state}&code=${randomProof()}`,
      f.callback() + "&state=" + f.stored()!.state,
    ]) await expect(f.flow.complete(callback, sender)).rejects.toMatchObject({ code: "CALLBACK_REJECTED" });
    expect(f.deps.complete).not.toHaveBeenCalled();
    expect(f.stored()).toBeDefined();
    await f.flow.complete(f.callback(), sender);
    expect(f.deps.complete).toHaveBeenCalledTimes(1);
  });

  test("invalidates replaced attempts, expired attempts and closed authorization tabs", async () => {
    const f = fixture();
    await f.flow.start();
    const oldSender = f.sender();
    const oldCallback = f.callback();
    await f.flow.start();
    await expect(f.flow.complete(oldCallback, oldSender)).rejects.toMatchObject({ code: "CALLBACK_REJECTED" });
    await f.flow.tabClosed(oldSender.tab!.id!);
    expect(f.stored()).toBeDefined();
    f.advance(5 * 60_000);
    await expect(f.flow.complete(f.callback(), f.sender())).rejects.toMatchObject({ code: "CALLBACK_REJECTED" });
    await f.flow.start();
    await f.flow.tabClosed(f.sender().tab!.id!);
    expect(f.stored()).toBeUndefined();
    expect(f.deps.complete).not.toHaveBeenCalled();
  });

  test("only one competing callback exchanges and uncertain failures cannot be replayed", async () => {
    const f = fixture();
    await f.flow.start();
    const sender = f.sender();
    const callback = f.callback();
    let fail!: () => void;
    f.deps.complete = mock(() => new Promise((_resolve, reject) => { fail = () => reject(new Error("Exchange unavailable")); }));
    const first = f.flow.complete(callback, sender).catch((error: unknown) => error);
    await expect(f.flow.complete(callback, sender)).rejects.toMatchObject({ code: "BUSY" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    fail();
    expect(await first).toMatchObject({ message: "Exchange unavailable" });
    await expect(f.flow.complete(callback, sender)).rejects.toMatchObject({ code: "CALLBACK_REJECTED" });
    expect(f.deps.complete).toHaveBeenCalledTimes(1);
  });

  test("failed navigation cleans up its tab and attempt; cancel invalidates pending authorization", async () => {
    const f = fixture();
    f.deps.navigateTab = mock(async () => { throw new Error("Browser private details"); });
    await expect(f.flow.start()).rejects.toMatchObject({ code: "AUTH_WINDOW_FAILED", message: "AUTH_WINDOW_FAILED" });
    expect(f.stored()).toBeUndefined();
    expect(f.deps.closeTab).toHaveBeenCalledWith(10);
    f.deps.navigateTab = mock(async () => {});
    await f.flow.start();
    const sender = f.sender();
    const callback = f.callback();
    await f.flow.cancel();
    await expect(f.flow.complete(callback, sender)).rejects.toMatchObject({ code: "CALLBACK_REJECTED" });
  });

  test("corrupt or future-dated private state never authorizes a session", async () => {
    const f = fixture();
    await f.flow.start();
    const current = f.stored()!;
    const callback = f.callback();
    const sender = f.sender();
    for (const value of [
      { ...current, createdAt: NaN }, { ...current, createdAt: Infinity },
      { ...current, createdAt: current.createdAt + 1 },
      { ...current, verifier: "bad" }, { ...current, tabId: -1 },
      { ...current, extra: "unexpected" },
    ]) {
      f.setStored(value);
      await expect(f.flow.complete(callback, sender)).rejects.toMatchObject({ code: "CALLBACK_REJECTED" });
    }
    expect(f.deps.complete).not.toHaveBeenCalled();
  });
});
