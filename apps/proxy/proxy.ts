import { Hono } from "hono";
import { logger } from "hono/logger";
import { cors } from "hono/cors";
import { bodyLimit } from "hono/body-limit";
import "dotenv/config";
import { AuthenticationError } from "@asc/auth";
import { parseWebOrigin, isExtensionId } from "@asc/contracts";
import { getDeviceAuth } from "./lib/device-auth";
import { requireDevice } from "./lib/require-device";
import userRouter from "./routes/user";
import settingsRouter from "./routes/settings";
import openRouterRoute from "./routes/openRouter";

const app = new Hono();
const webOrigin = parseWebOrigin(
  process.env.ASC_WEB_ORIGIN ??
    process.env.NEXT_PUBLIC_BASE_URL ??
    "http://localhost:3000",
  process.env.NODE_ENV !== "production",
);
const extensionOrigins = (process.env.ASC_EXTENSION_IDS ?? "")
  .split(",")
  .map((id) => id.trim())
  .filter(isExtensionId)
  .map((id) => `chrome-extension://${id}`);

app.onError((error, c) => {
  if (error instanceof AuthenticationError)
    return c.json({ error: "Authentication required" }, 401);
  return c.json({ error: "Service unavailable" }, 503);
});
app.use(
  "/*",
  cors({
    origin: (origin) =>
      [webOrigin, ...extensionOrigins].includes(origin) ? origin : undefined,
    allowHeaders: ["Authorization", "Content-Type"],
    allowMethods: ["POST", "GET", "OPTIONS"],
    maxAge: 600,
    credentials: false,
  }),
);
app.use(logger());
app.use(
  "/openrouter/*",
  bodyLimit({
    maxSize: 20_000_000,
    onError: (c) => c.json({ error: "Request too large" }, 413),
  }),
);
app.use("/openrouter/*", requireDevice(getDeviceAuth));
app.route("/user", userRouter);
app.route("/settings", settingsRouter);
app.route("/openrouter", openRouterRoute);
app.get("/health", (c) => c.json({ status: "ok", service: "asc-proxy" }));
export default { port: Number(process.env.PORT || 3002), fetch: app.fetch };
