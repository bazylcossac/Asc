import { describe, expect, mock, test } from "bun:test";
import { hashProof, randomProof, type DeviceCredentials } from "@asc/contracts";
import {
  createAccountController,
  type AccountDependencies,
} from "../src/background/account";

const redirectUri = `https://${"a".repeat(32)}.chromiumapp.org/callback`;
function fixture() {
  const credentials: DeviceCredentials = {
    accessToken: "access-token-with-sufficient-length",
    refreshToken: randomProof(),
    sessionId: crypto.randomUUID(),
    accountLabel: "user@example.com",
    accessExpiresAt: Date.now() + 600_000,
    refreshExpiresAt: Date.now() + 86_400_000,
  };
  const dependencies: AccountDependencies = {
    webOrigin: "https://asc.example",
    apiOrigin: "https://api.asc.example",
    redirectUri,
    readRefresh: mock(async () => undefined),
    readAccess: mock(async () => undefined),
    writeCredentials: mock(async () => {}),
    clearCredentials: mock(async () => {}),
    getDeviceId: mock(async () => crypto.randomUUID()),
    authorize: mock(
      async (url) =>
        `${redirectUri}?state=${new URL(url).searchParams.get("state")}&code=${randomProof()}`,
    ),
    request: mock(async () => Response.json(credentials)),
    authorizationTimeoutMs: 100,
  };
  return { credentials, dependencies };
}

describe("private account controller", () => {
  test("calls the HTTP transport without a dependency-object receiver, as native browser fetch requires", async () => {
    const { dependencies: deps, credentials } = fixture();
    let calls = 0;
    deps.request = async function (this: unknown, url, init) {
      if (this !== undefined) throw new TypeError("Illegal invocation");
      calls++;
      expect(url).toBe("https://api.asc.example/user/setupConnection");
      expect(init.method).toBe("POST");
      return Response.json(credentials);
    };
    await expect(deps.request("https://api.asc.example/user/setupConnection", {}))
      .rejects.toThrow("Illegal invocation");
    expect(await createAccountController(deps).startPairing()).toEqual({ connected: true, accountLabel: credentials.accountLabel });
    expect(calls).toBe(1);
    expect(deps.writeCredentials).toHaveBeenCalledWith(credentials);
  });
  test("separates transport exceptions from failed API responses without exposing their contents", async () => {
    for (const code of ["PAIRING_NETWORK_ERROR", "PAIRING_EXCHANGE_FAILED"] as const) {
      const { dependencies: deps } = fixture();
      deps.request = mock(async () => {
        if (code === "PAIRING_NETWORK_ERROR") throw new TypeError("private callback URL and code");
        return Response.json({ error: "private database detail" }, { status: 503 });
      });
      await expect(createAccountController(deps).startPairing()).rejects.toMatchObject({ code, message: code });
      expect(deps.writeCredentials).not.toHaveBeenCalled();
    }
  });
  test("account change listeners can check the stored session after pairing releases its guard", async () => {
    const { dependencies: deps } = fixture();
    let stored: DeviceCredentials | undefined;
    deps.readRefresh = async () => stored;
    deps.readAccess = async () => stored;
    deps.writeCredentials = async (credentials) => { stored = credentials; };
    deps.request = mock(async (url) => url.endsWith("/user/session")
      ? Response.json({ connected: true, accountLabel: stored?.accountLabel })
      : Response.json(fixture().credentials));
    const controller = createAccountController(deps);
    let notified!: (value: unknown) => void;
    const notification = new Promise((resolve) => { notified = resolve; });
    deps.accountChanged = async () => {
      expect(controller.isPairing()).toBe(false);
      notified(await controller.status());
    };
    await controller.startPairing();
    expect(await notification).toEqual({ connected: true, accountLabel: "user@example.com" });
  });
  test("pairs with the browser's exact Ungoogled Chromium callback and rejects a domain switch", async () => {
    const callback = `https://${"a".repeat(32)}.ch40m1umapp.qjz9zk/callback`;
    for (const switchDomain of [false, true]) {
      const { dependencies: deps } = fixture();
      deps.redirectUri = callback;
      const request = deps.request;
      deps.request = mock(async (url, init) => {
        expect(JSON.parse(String(init.body)).redirectUri).toBe(callback);
        return request(url, init);
      });
      deps.authorize = mock(async (url) => {
        const request = new URL(url);
        expect(request.searchParams.get("redirectUri")).toBe(callback);
        return `${switchDomain ? redirectUri : callback}?state=${request.searchParams.get("state")}&code=${randomProof()}`;
      });
      const pairing = createAccountController(deps).startPairing();
      if (switchDomain) {
        await expect(pairing).rejects.toMatchObject({ code: "CALLBACK_REJECTED" });
        expect(deps.request).not.toHaveBeenCalled();
        expect(deps.writeCredentials).not.toHaveBeenCalled();
      } else {
        expect(await pairing).toMatchObject({ connected: true });
        expect(deps.request).toHaveBeenCalledTimes(1);
      }
    }
  });
  test("pairs through an exact callback with PKCE, stores credentials and exposes only status", async () => {
    const { dependencies: deps, credentials } = fixture();
    let challenge = "";
    deps.authorize = mock(async (url) => {
      const authorization = new URL(url);
      expect(authorization.origin + authorization.pathname).toBe(
        "https://asc.example/connect",
      );
      challenge = authorization.searchParams.get("codeChallenge")!;
      expect(authorization.searchParams.get("redirectUri")).toBe(redirectUri);
      return `${redirectUri}?state=${authorization.searchParams.get("state")}&code=${randomProof()}`;
    });
    deps.request = mock(async (url, init) => {
      expect(url).toBe("https://api.asc.example/user/setupConnection");
      const body = JSON.parse(String(init.body));
      expect(await hashProof(body.codeVerifier)).toBe(challenge);
      expect(body.redirectUri).toBe(redirectUri);
      expect(Object.keys(body).sort()).toEqual([
        "code",
        "codeVerifier",
        "deviceId",
        "redirectUri",
      ]);
      expect(init).toMatchObject({
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
      });
      return Response.json(credentials);
    });
    expect(await createAccountController(deps).startPairing()).toEqual({
      connected: true,
      accountLabel: "user@example.com",
    });
    expect(deps.writeCredentials).toHaveBeenCalledWith(credentials);
  });
  test("rejects wrong state, callback host/path, duplicate parameters, fragments and extra fields before exchange", async () => {
    for (const callback of [
      () => `${redirectUri}?state=wrong&code=${randomProof()}`,
      (state: string) =>
        `https://evil.example/callback?state=${state}&code=${randomProof()}`,
      (state: string) =>
        `${redirectUri}/other?state=${state}&code=${randomProof()}`,
      (state: string) =>
        `${redirectUri}?state=${state}&state=${state}&code=${randomProof()}`,
      (state: string) =>
        `${redirectUri}?state=${state}&code=${randomProof()}#fragment`,
      (state: string) =>
        `${redirectUri}?state=${state}&code=${randomProof()}&token=secret`,
    ]) {
      const { dependencies: deps } = fixture();
      deps.authorize = async (url) =>
        callback(new URL(url).searchParams.get("state")!);
      await expect(
        createAccountController(deps).startPairing(),
      ).rejects.toMatchObject({ code: "CALLBACK_REJECTED" });
      expect(deps.request).not.toHaveBeenCalled();
      expect(deps.writeCredentials).not.toHaveBeenCalled();
    }
  });
  test("cancels late authorization without exchanging a code or modifying credentials", async () => {
    const { dependencies: deps } = fixture();
    let finish!: (url: string) => void;
    let state = "";
    deps.authorizationTimeoutMs = 5;
    deps.authorize = (url) => {
      state = new URL(url).searchParams.get("state")!;
      return new Promise((resolve) => {
        finish = resolve;
      });
    };
    const controller = createAccountController(deps);
    const pairing = controller.startPairing();
    await expect(controller.startPairing()).rejects.toMatchObject({
      code: "BUSY",
    });
    await expect(controller.disconnect()).rejects.toMatchObject({
      code: "BUSY",
    });
    await expect(pairing).rejects.toMatchObject({ code: "AUTH_TIMEOUT" });
    finish(`${redirectUri}?state=${state}&code=${randomProof()}`);
    await Promise.resolve();
    expect(deps.request).not.toHaveBeenCalled();
    expect(deps.writeCredentials).not.toHaveBeenCalled();
  });
  test("rejects malformed or unsuccessful exchange without writing partial credentials", async () => {
    for (const response of [
      Response.json({ accessToken: "incomplete" }),
      Response.json({ error: "private upstream detail" }, { status: 503 }),
    ]) {
      const { dependencies: deps } = fixture();
      deps.request = mock(async () => response);
      await expect(
        createAccountController(deps).startPairing(),
      ).rejects.toThrow();
      expect(deps.writeCredentials).not.toHaveBeenCalled();
    }
  });
  test("revokes the issued session and clears partial storage after a credential write fails", async () => {
    const { dependencies: deps, credentials } = fixture();
    deps.writeCredentials = mock(async () => {
      throw new Error("Storage full");
    });
    const urls: string[] = [];
    deps.request = async (url, init) => {
      urls.push(url);
      if (url.endsWith("/revoke"))
        expect(init.headers).toMatchObject({
          Authorization: `Bearer ${credentials.accessToken}`,
        });
      return Response.json(credentials);
    };
    await expect(
      createAccountController(deps).startPairing(),
    ).rejects.toMatchObject({ code: "PAIRING_STORAGE_FAILED" });
    expect(urls).toEqual([
      "https://api.asc.example/user/setupConnection",
      "https://api.asc.example/user/revoke",
    ]);
    expect(deps.clearCredentials).toHaveBeenCalledTimes(1);
  });
  test("rotates a refresh token once for concurrent requests and attaches access only inside the worker", async () => {
    const { dependencies: deps, credentials } = fixture();
    deps.readRefresh = async () => credentials;
    let current: DeviceCredentials | undefined;
    deps.readAccess = async () => current;
    deps.writeCredentials = async (value) => {
      current = value;
    };
    let rotations = 0;
    let requests = 0;
    deps.request = async (url, init) => {
      if (url.endsWith("/refresh")) {
        rotations++;
        await new Promise((resolve) => setTimeout(resolve, 5));
        return Response.json(credentials);
      }
      requests++;
      expect(init.headers).toMatchObject({
        Authorization: `Bearer ${credentials.accessToken}`,
      });
      return Response.json({ message: { content: "Answer" } });
    };
    const controller = createAccountController(deps);
    await Promise.all([
      controller.authenticatedRequest("/openrouter/describe", {}),
      controller.authenticatedRequest("/openrouter/describe", {}),
    ]);
    expect(rotations).toBe(1);
    expect(requests).toBe(2);
  });
  test("401 clears the connection without replaying a potentially billable request", async () => {
    const { dependencies: deps, credentials } = fixture();
    deps.readAccess = async () => credentials;
    deps.request = mock(async () =>
      Response.json({ error: "Rejected" }, { status: 401 }),
    );
    await expect(
      createAccountController(deps).authenticatedRequest(
        "/openrouter/describe",
        {},
      ),
    ).rejects.toMatchObject({ code: "NOT_CONNECTED" });
    expect(deps.request).toHaveBeenCalledTimes(1);
    expect(deps.clearCredentials).toHaveBeenCalledTimes(1);
  });
  test("a stale failure from the previous account cannot clear a newly paired account", async () => {
    const { dependencies: deps, credentials } = fixture();
    deps.readAccess = async () => credentials;
    let finish!: (response: Response) => void;
    let started!: () => void;
    const inFlight = new Promise<void>((resolve) => {
      started = resolve;
    });
    deps.request = async (url) => {
      if (url.endsWith("/describe")) {
        started();
        return new Promise((resolve) => {
          finish = resolve;
        });
      }
      return Response.json(credentials);
    };
    const controller = createAccountController(deps);
    const oldRequest = controller.authenticatedRequest(
      "/openrouter/describe",
      {},
    );
    await inFlight;
    await controller.startPairing();
    finish(Response.json({}, { status: 401 }));
    await expect(oldRequest).rejects.toMatchObject({ code: "BUSY" });
    expect(deps.clearCredentials).not.toHaveBeenCalled();
  });
  test("revokes before local disconnect and retains retry ability when the server is unavailable", async () => {
    const { dependencies: deps, credentials } = fixture();
    deps.readRefresh = async () => credentials;
    deps.readAccess = async () => credentials;
    deps.request = async () => Response.json({}, { status: 503 });
    const controller = createAccountController(deps);
    await expect(controller.disconnect()).rejects.toThrow();
    expect(deps.clearCredentials).not.toHaveBeenCalled();
    deps.request = async () => Response.json({ connected: false });
    await controller.disconnect();
    expect(deps.clearCredentials).toHaveBeenCalledTimes(1);
  });
});
