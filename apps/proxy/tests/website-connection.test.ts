// These pure website modules run without Next.js, OAuth providers or a production database.
import { describe, expect, mock, test } from "bun:test";
import { authorizeExtension } from "../../website/utils/extension-authorization";
import {
  createWebsiteExtensionClient,
  safeReturnTo,
  completeExtensionConnection,
} from "../../website/utils/extension-client";
import { RPC, randomProof, rpcResponse } from "@asc/contracts";

const extensionId = "a".repeat(32);
const origin = "https://asc.example";
const request = () => ({
  state: randomProof(),
  codeChallenge: randomProof(),
  redirectUri: `https://${extensionId}.chromiumapp.org/callback`,
});
function dependencies() {
  return {
    origin,
    extensionIds: extensionId,
    getUser: mock(
      async (): Promise<{ id: string } | null> => ({
        id: "authenticated-user",
      }),
    ),
    issue: mock<
      (
        id: string,
        request: unknown,
        allowed: string[],
      ) => Promise<{ redirectUrl: string }>
    >(async () => ({ redirectUrl: "https://callback.example/" })),
  };
}

describe("website authorization", () => {
  test("tab transport keeps the same authenticated identity and ID allowlist", async () => {
    const deps = dependencies();
    const input = { ...request(), transport: "tab" as const };
    expect(await authorizeExtension(input, new Headers({ origin }), deps)).toMatchObject({ ok: true });
    expect(deps.issue).toHaveBeenCalledWith("authenticated-user", input, [extensionId]);
    deps.issue.mockClear();
    for (const invalid of [{ ...input, transport: "untrusted" }, { ...input, userId: "victim" }])
      expect(await authorizeExtension(invalid, new Headers({ origin }), deps)).toMatchObject({ ok: false });
    expect(deps.issue).not.toHaveBeenCalled();
  });
  test("Ungoogled Chromium callback still requires the allowed installation ID", async () => {
    const deps = dependencies();
    const input = { ...request(), redirectUri: `https://${extensionId}.ch40m1umapp.qjz9zk/callback` };
    expect(await authorizeExtension(input, new Headers({ origin }), deps)).toMatchObject({ ok: true });
    expect(deps.issue).toHaveBeenCalledWith("authenticated-user", input, [extensionId]);
    deps.issue.mockClear();
    expect(await authorizeExtension({ ...input, redirectUri: `https://${"b".repeat(32)}.ch40m1umapp.qjz9zk/callback` }, new Headers({ origin }), deps)).toMatchObject({ ok: false });
    expect(deps.issue).not.toHaveBeenCalled();
  });
  test("identity comes exclusively from the authenticated server session", async () => {
    const deps = dependencies();
    const input = request();
    expect(
      await authorizeExtension(input, new Headers({ origin }), deps),
    ).toMatchObject({ ok: true });
    expect(deps.issue).toHaveBeenCalledWith("authenticated-user", input, [
      extensionId,
    ]);
  });
  test("missing/foreign Origin, unknown extension, extra userId and signed-out users cannot issue grants", async () => {
    for (const suppliedOrigin of [
      undefined,
      "https://evil.example",
      "null",
      origin + ".evil",
      origin + ":444",
    ]) {
      const deps = dependencies();
      expect(
        await authorizeExtension(
          request(),
          new Headers(suppliedOrigin ? { origin: suppliedOrigin } : {}),
          deps,
        ),
      ).toMatchObject({ ok: false });
      expect(deps.issue).not.toHaveBeenCalled();
    }
    for (const input of [
      { ...request(), userId: "victim" },
      {
        ...request(),
        redirectUri: `https://${"b".repeat(32)}.chromiumapp.org/callback`,
      },
    ]) {
      const deps = dependencies();
      expect(
        await authorizeExtension(input, new Headers({ origin }), deps),
      ).toMatchObject({ ok: false });
      expect(deps.issue).not.toHaveBeenCalled();
    }
    const deps = dependencies();
    deps.getUser.mockImplementation(async () => null);
    expect(
      await authorizeExtension(request(), new Headers({ origin }), deps),
    ).toMatchObject({ ok: false });
    expect(deps.issue).not.toHaveBeenCalled();
  });
  test("database and session failures never expose raw details", async () => {
    const deps = dependencies();
    deps.issue.mockImplementation(async () => {
      throw new Error("database password");
    });
    const result = await authorizeExtension(
      request(),
      new Headers({ origin }),
      deps,
    );
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain("password");
  });
});

describe("website extension client", () => {
  test("tab completion delivers only the bound callback to the exact installation and requires a validated acknowledgement", async () => {
    const input = { ...request(), transport: "tab" as const };
    const redirectUrl = `${input.redirectUri}?state=${input.state}&code=${randomProof()}`;
    const sendMessage = mock((id, message, reply) => {
      expect(id).toBe(extensionId);
      expect(message.type).toBe(RPC.COMPLETE_PAIRING);
      expect(message.payload).toEqual({ redirectUrl });
      reply(rpcResponse(message, { connected: true }));
    });
    const original = Object.getOwnPropertyDescriptor(globalThis, "chrome");
    Object.defineProperty(globalThis, "chrome", { configurable: true, value: { runtime: { sendMessage } } });
    try {
      expect(await completeExtensionConnection(input, redirectUrl)).toEqual({ connected: true });
      expect(sendMessage).toHaveBeenCalledTimes(1);
      sendMessage.mockClear();
      await expect(completeExtensionConnection({ ...input, transport: undefined }, redirectUrl)).rejects.toThrow();
      await expect(completeExtensionConnection(input, redirectUrl + "&token=secret")).rejects.toThrow();
      await expect(completeExtensionConnection(input, redirectUrl.replace(input.state, randomProof()))).rejects.toThrow();
      expect(sendMessage).not.toHaveBeenCalled();
    } finally {
      if (original) Object.defineProperty(globalThis, "chrome", original);
      else Reflect.deleteProperty(globalThis, "chrome");
    }
  });
  test("uses Chrome's external channel with configured extension ID and validated replies", async () => {
    const sendMessage = mock((id, input, reply) => {
      expect(id).toBe(extensionId);
      reply(rpcResponse(input, { installed: true, version: "1" }));
    });
    expect(
      await createWebsiteExtensionClient(
        { sendMessage },
        extensionId,
      )(RPC.HELLO),
    ).toEqual({ installed: true, version: "1" });
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });
  test("missing runtime, invalid IDs and wrong reply correlation fail", async () => {
    await expect(
      createWebsiteExtensionClient(undefined, extensionId)(RPC.HELLO),
    ).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    const sendMessage = mock(() => {});
    await expect(
      createWebsiteExtensionClient({ sendMessage }, "invalid")(RPC.HELLO),
    ).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    expect(sendMessage).not.toHaveBeenCalled();
    await expect(
      createWebsiteExtensionClient(
        {
          sendMessage: (_id, input, reply) =>
            reply({
              ...rpcResponse(input, { installed: true, version: "1" }),
              requestId: crypto.randomUUID(),
            }),
        },
        extensionId,
      )(RPC.HELLO),
    ).rejects.toMatchObject({ code: "INVALID_REQUEST" });
  });
  test("return-to permits only local account routes", () => {
    for (const value of [
      null,
      "//evil.example",
      "/\\evil.example",
      "https://evil.example",
      "/login",
      "/dashboard/../../evil",
      "/connectx",
    ])
      expect(safeReturnTo(value)).toBe("/dashboard");
    expect(safeReturnTo("/connect?state=example")).toBe(
      "/connect?state=example",
    );
    expect(safeReturnTo("/dashboard/settings")).toBe("/dashboard/settings");
  });
});
