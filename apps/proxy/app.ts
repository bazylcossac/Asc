import { Hono } from "hono";
import { logger } from "hono/logger";
import { cors } from "hono/cors";
import "dotenv/config";
import { AuthenticationError } from "@asc/auth";
import { parseWebOrigin, isExtensionId } from "@asc/contracts";
import { limitAddress } from "./lib/rate-limit";
import userRouter from "./routes/user";
import settingsRouter from "./routes/settings";

/**
 * What Asc Desktop and the extension need for their account. The website serves it too, so
 * nothing here may cost money. `proxy.ts` adds the questions.
 */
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
// Generous for a company behind one address, but not for a loop.
app.use("/*", limitAddress(300));
for (const path of ["/user/setupConnection", "/user/refresh"])
  app.use(path, limitAddress(60));
app.route("/user", userRouter);
app.route("/settings", settingsRouter);
app.get("/health", (c) => c.json({ status: "ok", service: "asc-proxy" }));
export default app;
