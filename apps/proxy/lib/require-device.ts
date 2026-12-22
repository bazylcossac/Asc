import type { MiddlewareHandler } from "hono";
import { AuthenticationError, type DeviceAuth } from "@asc/auth";
import { bearerToken } from "../routes/device";

export function requireDevice(
  getAuth: () => Pick<DeviceAuth, "authenticate">,
): MiddlewareHandler {
  return async (c, next) => {
    c.header("Cache-Control", "no-store");
    const token = bearerToken(c.req.header("Authorization"));
    if (!token) throw new AuthenticationError();
    await getAuth().authenticate(token);
    await next();
  };
}
