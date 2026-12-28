import { describe, expect, mock, test } from "bun:test";
import {
  DEFAULT_PREFERENCES,
  createRpcClient,
  parseRpcRequest,
  parseRpcResponse,
  parseDescribeRequest,
  RPC,
  rpcResponse,
  parseWebOrigin,
  type RpcRequest,
} from "@asc/contracts";
import {
  createMessageRouter,
  type RouterDependencies,
  type MessageSender,
} from "../src/background/router";
import { createCapture } from "../src/background/capture";

const extensionId = "a".repeat(32);
const webOrigin = "https://asc.example";
const message = (type: RpcRequest["type"] = RPC.HELLO): RpcRequest => ({
  protocolVersion: 1,
  requestId: crypto.randomUUID(),
  type,
});
const website: MessageSender = {
  url: webOrigin + "/dashboard",
  origin: webOrigin,
  frameId: 0,
  tab: { id: 5, url: webOrigin },
};
const overlay: MessageSender = {
  id: extensionId,
  url: `chrome-extension://${extensionId}/overlay.html`,
  frameId: 4,
  documentId: "document",
  tab: { id: 1, windowId: 2, url: "https://page.example/" },
};
/** The script on the visited page. */
const content: MessageSender = {
  id: extensionId,
  url: "https://page.example/",
  frameId: 0,
  documentId: "document",
  tab: overlay.tab,
};
const privatePage: MessageSender = {
  id: extensionId,
  url: `chrome-extension://${extensionId}/connect.html`,
  tab: { id: 3 },
  frameId: 0,
};

function setup(overrides: Partial<RouterDependencies> = {}) {
  const deps: RouterDependencies = {
    ready: Promise.resolve(),
    openConnection: mock(async () => {}),
    startPairing: mock(async () => ({
      connected: true,
      accountLabel: "user@example.com",
    })),
    connectionStatus: mock(async () => ({ connected: false })),
    disconnect: mock(async () => {}),
    capture: mock(async () => "data:image/png;base64,aW1hZ2U="),
    describe: mock(async () => ({ message: { content: "Answer" } })),
    maintenance: mock(async () => ({ maintenanceMode: false })),
    preferences: mock(async () => DEFAULT_PREFERENCES),
    setPreferences: mock(async (change) => ({
      ...DEFAULT_PREFERENCES,
      ...change,
    })),
    desktopStatus: mock(async () => ({ running: false })),
    settings: mock(async () => ({ theme: "glacier" })),
    ...overrides,
  };
  return {
    deps,
    router: createMessageRouter(
      { extensionId, webOrigin, version: "1.0" },
      deps,
    ),
  };
}

describe("strict protocol and response correlation", () => {
  test("website sign-in notification is only a hint from an exact top-level website origin", async () => {
    const websiteSignedIn = mock(async () => {});
    const { router, deps } = setup({ websiteSignedIn });
    expect(
      await router.external(message(RPC.WEBSITE_SIGNED_IN), website),
    ).toMatchObject({ ok: true, result: { received: true } });
    expect(websiteSignedIn).toHaveBeenCalledTimes(1);
    expect(deps.startPairing).not.toHaveBeenCalled();
    expect(deps.disconnect).not.toHaveBeenCalled();
    for (const sender of [
      { ...website, frameId: 1 },
      { ...website, origin: "https://evil.example" },
      { ...website, url: "https://evil.example/" },
    ])
      expect(
        await router.external(message(RPC.WEBSITE_SIGNED_IN), sender),
      ).toMatchObject({ ok: false, error: "FORBIDDEN" });
    expect(
      parseRpcRequest({
        ...message(RPC.WEBSITE_SIGNED_IN),
        payload: { token: "fake" },
      }),
    ).toBeUndefined();
    expect(websiteSignedIn).toHaveBeenCalledTimes(1);
  });
  test("content UI receives an authentication boolean without account identifiers", async () => {
    const { router } = setup({
      connectionStatus: async () => ({
        connected: true,
        accountLabel: "private@example.com",
      }),
    });
    const result = await router.internal(message(RPC.AUTH_STATUS), overlay);
    expect(result).toMatchObject({ ok: true, result: { authenticated: true } });
    expect(JSON.stringify(result)).not.toContain("private@example.com");
    expect(
      await router.external(message(RPC.AUTH_STATUS), website),
    ).toMatchObject({ ok: false, error: "FORBIDDEN" });
  });
  test("rejects old, unknown, oversized and ambiguous messages", () => {
    for (const input of [
      null,
      { type: "EXTENSION_SETUP", setupToken: "secret" },
      { ...message(), protocolVersion: 2 },
      { ...message(), requestId: "id" },
      { ...message(), token: "secret" },
      { ...message(), payload: {} },
      { ...message(), type: "API_REQUEST" },
    ]) {
      expect(parseRpcRequest(input)).toBeUndefined();
    }
    for (const payload of [
      { query: "x", imageUrls: [], userId: "victim" },
      { query: "x".repeat(8001), imageUrls: [] },
      { query: "x", imageUrls: ["https://private/image"] },
      { query: "x", imageUrls: [], websiteUrl: "https://user:password@site/" },
      { query: "x", imageUrls: Array(5).fill("data:image/png;base64,YQ==") },
    ])
      expect(parseDescribeRequest(payload)).toBeUndefined();
  });
  test("rejects mismatched IDs, types, versions and secret-bearing responses", () => {
    const request = message();
    const valid = rpcResponse(request, { installed: true, version: "1" });
    expect(parseRpcResponse(request, valid)).toEqual(valid);
    for (const altered of [
      { ...valid, requestId: crypto.randomUUID() },
      { ...valid, type: RPC.START_PAIRING },
      { ...valid, protocolVersion: 2 },
      {
        ...valid,
        result: { installed: true, version: "1", refreshToken: "secret" },
      },
    ])
      expect(parseRpcResponse(request, altered)).toBeUndefined();
  });
  test("client times out, ignores late replies and does not transport aborted requests", async () => {
    let reply!: (value: unknown) => void;
    let sent!: RpcRequest;
    const client = createRpcClient((request, callback) => {
      sent = request;
      reply = callback;
    });
    await expect(
      client(RPC.HELLO, undefined, { timeoutMs: 5 }),
    ).rejects.toMatchObject({ code: "TIMEOUT" });
    reply(rpcResponse(sent, { installed: true, version: "1" }));
    const transport = mock(() => {});
    await expect(
      createRpcClient(transport)(RPC.HELLO, undefined, {
        signal: AbortSignal.abort(),
      }),
    ).rejects.toMatchObject({ code: "TIMEOUT" });
    expect(transport).not.toHaveBeenCalled();
  });
  test("runtime and thrown errors are redacted", async () => {
    await expect(
      createRpcClient(() => {
        throw new Error("private credential");
      })(RPC.HELLO),
    ).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    await expect(
      createRpcClient((_request, reply) =>
        reply(undefined, "private credential"),
      )(RPC.HELLO),
    ).rejects.not.toThrow("private credential");
  });
  test("configuration accepts exact origins only", () => {
    for (const origin of [
      "http://asc.example",
      "https://user:secret@asc.example",
      "https://asc.example/path",
      "https://asc.example?x=1",
    ])
      expect(() => parseWebOrigin(origin)).toThrow();
    expect(parseWebOrigin("http://localhost:3000", true)).toBe(
      "http://localhost:3000",
    );
  });
});

describe("sender trust boundaries", () => {
  test("tab authorization can start only in private UI and can finish only from the trusted website", async () => {
    const startTabPairing = mock(async () => ({ opened: true as const }));
    const completePairing = mock(async () => {});
    const { router } = setup({ startTabPairing, completePairing });
    const callback = { ...message(RPC.COMPLETE_PAIRING), payload: { redirectUrl: "https://callback.example/" } };
    expect(await router.internal(message(RPC.START_TAB_PAIRING), privatePage)).toMatchObject({ ok: true, result: { opened: true } });
    expect(await router.internal(message(RPC.START_TAB_PAIRING), overlay)).toMatchObject({ ok: false, error: "FORBIDDEN" });
    expect(await router.external(message(RPC.START_TAB_PAIRING), website)).toMatchObject({ ok: false, error: "FORBIDDEN" });
    expect(startTabPairing).toHaveBeenCalledTimes(1);
    expect(await router.internal(callback, privatePage)).toMatchObject({ ok: false, error: "FORBIDDEN" });
    expect(await router.internal(callback, overlay)).toMatchObject({ ok: false, error: "FORBIDDEN" });
    expect(await router.external(callback, { ...website, frameId: 1 })).toMatchObject({ ok: false, error: "FORBIDDEN" });
    expect(await router.external(callback, { ...website, origin: "https://evil.example" })).toMatchObject({ ok: false, error: "FORBIDDEN" });
    expect(completePairing).not.toHaveBeenCalled();
    expect(await router.external(callback, website)).toMatchObject({ ok: true, result: { connected: true } });
    expect(completePairing).toHaveBeenCalledWith(callback.payload.redirectUrl, website);
    expect(parseRpcRequest({ ...callback, payload: { ...callback.payload, accessToken: "secret" } })).toBeUndefined();
    expect(parseRpcRequest({ ...callback, payload: { redirectUrl: "a".repeat(1025) } })).toBeUndefined();
  });
  test("website receives installation metadata, never account or device details", async () => {
    const { router, deps } = setup();
    expect(await router.external(message(), website)).toMatchObject({
      ok: true,
      result: { installed: true, version: "1.0" },
    });
    expect(
      await router.external(message(RPC.OPEN_CONNECTION), website),
    ).toMatchObject({ ok: true });
    for (const type of [
      RPC.START_PAIRING,
      RPC.CONNECTION_STATUS,
      RPC.DISCONNECT,
      RPC.CAPTURE,
    ]) {
      expect(await router.external(message(type), website)).toMatchObject({
        ok: false,
        error: "FORBIDDEN",
      });
    }
    expect(deps.startPairing).not.toHaveBeenCalled();
    expect(deps.connectionStatus).not.toHaveBeenCalled();
  });
  test("rejects lookalike domains, wrong port, opaque origins, frames and other extensions", async () => {
    const { router, deps } = setup();
    for (const sender of [
      { ...website, url: "https://asc.example.evil/" },
      { ...website, url: "https://asc.example:444/" },
      { ...website, origin: "null" },
      { ...website, frameId: 1 },
      { ...website, tab: { url: "https://evil.example/" } },
      { ...website, frameId: undefined },
      { ...website, tab: undefined },
      { ...website, id: "b".repeat(32) },
      { url: `chrome-extension://${extensionId}/connect.html` },
    ]) {
      expect(
        await router.external(message(RPC.OPEN_CONNECTION), sender),
      ).toMatchObject({ ok: false, error: "FORBIDDEN" });
    }
    expect(deps.openConnection).not.toHaveBeenCalled();
  });
  test("the window on a page can ask questions but cannot read or replace credentials", async () => {
    const { router, deps } = setup();
    for (const type of [
      RPC.START_PAIRING,
      RPC.CONNECTION_STATUS,
      RPC.DISCONNECT,
    ])
      expect(await router.internal(message(type), overlay)).toMatchObject({
        error: "FORBIDDEN",
      });
    expect(
      await router.internal(
        {
          ...message(RPC.DESCRIBE),
          payload: { query: "Question", imageUrls: [] },
        },
        overlay,
      ),
    ).toMatchObject({ ok: true, result: { message: { content: "Answer" } } });
    expect(deps.startPairing).not.toHaveBeenCalled();
    for (const sender of [
      content,
      { ...overlay, frameId: 0 },
      { ...overlay, id: "other" },
      { ...overlay, documentId: undefined },
      { ...overlay, url: overlay.url + "?x=1" },
      { ...overlay, url: "https://page.example/overlay.html" },
    ]) {
      expect(await router.internal(message(RPC.CAPTURE), sender)).toMatchObject(
        { error: "FORBIDDEN" },
      );
    }
  });
  test("only a private top-level extension page can start pairing", async () => {
    const { router, deps } = setup();
    expect(
      await router.internal(message(RPC.START_PAIRING), privatePage),
    ).toMatchObject({ ok: true, result: { connected: true } });
    expect(deps.startPairing).toHaveBeenCalledTimes(1);
    for (const sender of [
      { ...privatePage, frameId: 1 },
      { ...privatePage, url: privatePage.url + "?x=1" },
      { ...privatePage, id: "other" },
    ]) {
      expect(
        await router.internal(message(RPC.START_PAIRING), sender),
      ).toMatchObject({ error: "FORBIDDEN" });
    }
  });
  test("fails closed if secure storage initialization fails and redacts provider output", async () => {
    const ready = Promise.reject(new Error("secret failure"));
    const { router } = setup({ ready });
    expect(
      await router.internal(message(RPC.START_PAIRING), privatePage),
    ).toMatchObject({ error: "SERVICE_UNAVAILABLE" });
    const unsafe = setup({
      connectionStatus: async () => ({
        connected: true,
        refreshToken: "secret",
      }),
    });
    expect(
      await unsafe.router.internal(message(RPC.CONNECTION_STATUS), privatePage),
    ).toMatchObject({ error: "SERVICE_UNAVAILABLE" });
  });
});

describe("capture ownership", () => {
  test("rejects a switch away and back or a same-URL reload during capture", async () => {
    let invalidate!: () => void;
    const stop = mock(() => {});
    const tab = { id: 1, windowId: 2, active: true, url: overlay.tab!.url };
    const capture = createCapture(
      async () => tab,
      async () => {
        invalidate();
        return "image";
      },
      (_tab, _window, callback) => {
        invalidate = callback;
        return stop;
      },
    );
    await expect(capture(overlay)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(stop).toHaveBeenCalledTimes(1);
  });
  test("captures the sender window and validates the tab before and after", async () => {
    const tab = { id: 1, windowId: 2, active: true, url: overlay.tab!.url };
    const captureWindow = mock(async () => "image");
    expect(await createCapture(async () => tab, captureWindow)(overlay)).toBe(
      "image",
    );
    expect(captureWindow).toHaveBeenCalledWith(2);
    const read = mock(async () => tab)
      .mockImplementationOnce(async () => tab)
      .mockImplementationOnce(async () => ({ ...tab, active: false }));
    await expect(
      createCapture(read, captureWindow)(overlay),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  test("does not capture inactive or navigated tabs", async () => {
    const capture = mock(async () => "image");
    for (const tab of [
      { id: 1, windowId: 2, active: false, url: overlay.tab!.url },
      { id: 1, windowId: 2, active: true, url: "https://other/" },
    ]) {
      await expect(
        createCapture(async () => tab, capture)(overlay),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(capture).not.toHaveBeenCalled();
  });
});
