import { afterEach, describe, expect, mock, test } from "bun:test";
import { setupConnection } from "../src/background/setup-connection";
import { connectWithSetupToken } from "../src/lib/connection";
import { normalizeDeviceId } from "../src/lib/device";
import type { ExtensionSetupResult, SetupConnectionResponse } from "@asc/contracts";

const tokens: SetupConnectionResponse = {
  accessToken: "access",
  refreshToken: "refresh",
  expireIn: 1900000000,
  sessionId: "session",
};

function dependencies(stored: { deviceId?: unknown; settings?: unknown } = {}) {
  return {
    baseUrl: "http://proxy.test",
    getStored: mock(async () => stored),
    saveStored: mock<(items: Record<string, unknown>) => Promise<void>>(async () => {}),
    request: mock<(url: string, options: RequestInit) => Promise<Response>>(async () => Response.json(tokens)),
    createDeviceId: mock(() => "new-device"),
  };
}

describe("setup connection", () => {
  test("pairs with a trimmed token and saves the returned credentials", async () => {
    const deps = dependencies();
    expect(await setupConnection("  setup-token  ", deps))
      .toEqual({ ok: true, deviceId: "new-device", sessionId: "session" });
    expect(JSON.parse(String(deps.request.mock.calls[0]?.[1].body)))
      .toEqual({ setupToken: "setup-token", deviceId: "new-device" });
    expect(deps.saveStored).toHaveBeenCalledWith({
      tokens, deviceId: "new-device", settings: { popup: "", extension: "" },
    });
  });

  test("reuses old device IDs and preserves keybindings", async () => {
    const settings = { popup: "Alt+Enter", extension: "Alt+V" };
    const deps = dependencies({ deviceId: { deviceId: "old-device" }, settings });
    await setupConnection("setup-token", deps);
    expect(deps.createDeviceId).not.toHaveBeenCalled();
    expect(deps.saveStored).toHaveBeenCalledWith({ tokens, deviceId: "old-device", settings });
    expect(normalizeDeviceId("current-device")).toBe("current-device");
    expect(normalizeDeviceId(null)).toBeUndefined();
  });

  test("does not save anything after HTTP or malformed-response failures", async () => {
    const deps = dependencies();
    deps.request.mockImplementation(async () => Response.json({ error: "Expired setup token" }, { status: 401 }));
    await expect(setupConnection("expired", deps)).rejects.toThrow("Expired setup token");
    deps.request.mockImplementation(async () => Response.json({ accessToken: "only-one-field" }));
    await expect(setupConnection("invalid-response", deps)).rejects.toThrow("invalid connection response");
    expect(deps.saveStored).not.toHaveBeenCalled();
  });

  test("does not report success when network or storage fails", async () => {
    const deps = dependencies();
    deps.request.mockImplementationOnce(async () => { throw new Error("Offline"); });
    await expect(setupConnection("token", deps)).rejects.toThrow("Offline");
    deps.saveStored.mockImplementation(async () => { throw new Error("Storage unavailable"); });
    await expect(setupConnection("token", deps)).rejects.toThrow("Storage unavailable");
  });

  test("rejects empty tokens before accessing storage or the network", async () => {
    const deps = dependencies();
    await expect(setupConnection("  ", deps)).rejects.toThrow("Enter a setup token");
    expect(deps.getStored).not.toHaveBeenCalled();
    expect(deps.request).not.toHaveBeenCalled();
  });
});

const originalChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome");
afterEach(() => {
  if (originalChrome) Object.defineProperty(globalThis, "chrome", originalChrome);
  else Reflect.deleteProperty(globalThis, "chrome");
});

function runtimeResponse(response: ExtensionSetupResult | undefined, error?: string) {
  const sendMessage = mock((_message: unknown, callback: (value: ExtensionSetupResult | undefined) => void) => callback(response));
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: { runtime: { sendMessage, lastError: error ? { message: error } : undefined } },
  });
  return sendMessage;
}

describe("manual pairing request", () => {
  test("waits for successful service-worker confirmation", async () => {
    const success = { ok: true, deviceId: "device", sessionId: "session" } as const;
    const send = runtimeResponse(success);
    expect(await connectWithSetupToken("  token  ")).toEqual(success);
    expect(send.mock.calls[0]?.[0]).toEqual({ type: "EXTENSION_SETUP", setupToken: "token" });
  });

  test("surfaces setup, runtime and missing-response errors", async () => {
    runtimeResponse({ ok: false, error: "Expired token" });
    await expect(connectWithSetupToken("token")).rejects.toThrow("Expired token");
    runtimeResponse(undefined, "Worker unavailable");
    await expect(connectWithSetupToken("token")).rejects.toThrow("Worker unavailable");
    runtimeResponse(undefined);
    await expect(connectWithSetupToken("token")).rejects.toThrow("did not respond");
  });
});
