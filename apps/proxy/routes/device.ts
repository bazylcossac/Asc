import { Hono } from "hono";
import { AuthenticationError, type DeviceAuth } from "@asc/auth";
import type { AccountSettingsStore } from "@asc/auth/settings";
import { parseAccountSettings } from "@asc/contracts";
import { bodyLimit } from "hono/body-limit";
import { createCounter, tooMany } from "../lib/rate-limit";

export function bearerToken(header: string | undefined): string | undefined {
  return header && /^Bearer ([A-Za-z0-9._-]{20,4096})$/.exec(header)?.[1];
}

export function createDeviceRouter(
  getAuth: () => DeviceAuth,
  settings: AccountSettingsStore,
) {
  const router = new Hono();
  router.onError((error, c) =>
    error instanceof AuthenticationError
      ? c.json({ error: "Authentication required" }, 401)
      : c.json({ error: "Connection service unavailable" }, 503),
  );
  const limit = (maxSize: number) =>
    bodyLimit({
      maxSize,
      onError: (c) => c.json({ error: "Request too large" }, 413),
    });
  // A full list of favorite models does not fit in the limit for credentials.
  const [small, large] = [limit(4096), limit(16_384)];
  router.use("*", (c, next) =>
    (c.req.path.endsWith("/settings") ? large : small)(c, next),
  );
  router.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });
  router.post("/setupConnection", async (c) => {
    const input = await c.req.json<unknown>().catch(() => null);
    return c.json(await getAuth().exchange(input));
  });
  router.post("/refresh", async (c) => {
    const input = await c.req.json<unknown>().catch(() => null);
    return c.json(await getAuth().refresh(input));
  });
  router.get("/session", async (c) => {
    const token = bearerToken(c.req.header("Authorization"));
    if (!token) throw new AuthenticationError();
    const session = await getAuth().authenticate(token);
    return c.json({ connected: true, accountLabel: session.accountLabel });
  });
  router.post("/revoke", async (c) => {
    const token = bearerToken(c.req.header("Authorization"));
    if (!token) throw new AuthenticationError();
    await getAuth().revoke(token);
    return c.json({ connected: false });
  });
  router.post("/deleteAccount", async (c) => {
    const token = bearerToken(c.req.header("Authorization"));
    if (!token) throw new AuthenticationError();
    await getAuth().remove(token);
    return c.json({ deleted: true });
  });
  const userOf = async (header: string | undefined) => {
    const token = bearerToken(header);
    if (!token) throw new AuthenticationError();
    return (await getAuth().authenticate(token)).userId;
  };
  router.get("/settings", async (c) => {
    const userId = await userOf(c.req.header("Authorization"));
    return c.json({ settings: await settings.read(userId) });
  });
  const saves = createCounter(60, 60_000);
  router.post("/settings", async (c) => {
    const userId = await userOf(c.req.header("Authorization"));
    const seconds = saves(userId);
    if (seconds) return tooMany(c, seconds);
    const body = await c.req.json<unknown>().catch(() => null);
    const change = parseAccountSettings(
      (body as { settings?: unknown } | null)?.settings,
    );
    if (!change) return c.json({ error: "Unknown settings" }, 400);
    return c.json({ settings: await settings.save(userId, change) });
  });
  for (const legacy of [
    "/generateSetupToken",
    "/markDeviceAsConnected",
    "/isDeviceConnected",
  ]) {
    router.all(legacy, (c) =>
      c.json(
        {
          error:
            "This insecure legacy operation has been removed. Reconnect the extension.",
        },
        410,
      ),
    );
  }
  return router;
}
