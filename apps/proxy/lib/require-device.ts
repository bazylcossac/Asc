import type { MiddlewareHandler } from "hono";
import { AuthenticationError, type DeviceAuth } from "@asc/auth";
import { bearerToken } from "../routes/device";
import { createCounter, tooMany } from "./rate-limit";

/** Every request behind this costs money, so each account has a share. */
export function requireDevice(
  getAuth: () => Pick<DeviceAuth, "authenticate">,
  { perMinute = 10, perDay = 200 } = {},
): MiddlewareHandler {
  const counters = [
    createCounter(perMinute, 60_000),
    createCounter(perDay, 24 * 60 * 60_000),
  ];
  return async (c, next) => {
    c.header("Cache-Control", "no-store");
    const token = bearerToken(c.req.header("Authorization"));
    if (!token) throw new AuthenticationError();
    const { userId } = await getAuth().authenticate(token);
    for (const count of counters) {
      const seconds = count(userId);
      if (seconds) return tooMany(c, seconds);
    }
    await next();
  };
}
