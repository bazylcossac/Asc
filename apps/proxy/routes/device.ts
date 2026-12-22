import { Hono } from "hono";
import { AuthenticationError, type DeviceAuth } from "@asc/auth";
import { bodyLimit } from "hono/body-limit";

export function bearerToken(header: string | undefined): string | undefined {
  return header && /^Bearer ([A-Za-z0-9._-]{20,4096})$/.exec(header)?.[1];
}

export function createDeviceRouter(getAuth: () => DeviceAuth) {
  const router = new Hono();
  router.onError((error, c) =>
    error instanceof AuthenticationError
      ? c.json({ error: "Authentication required" }, 401)
      : c.json({ error: "Connection service unavailable" }, 503),
  );
  router.use(
    "*",
    bodyLimit({
      maxSize: 4096,
      onError: (c) => c.json({ error: "Request too large" }, 413),
    }),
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
