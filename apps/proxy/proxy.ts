import { Hono } from "hono";
import { logger } from "hono/logger";
import { cors } from "hono/cors";
import "dotenv/config";
import userRouter from "./routes/user";
import settingsRouter from "./routes/settings";
import openRouterRoute from "./routes/openRouter";
import redisClient from "./utils/redis";

const app = new Hono();

app.use(
  "/*",
  cors({
    origin: (origin) => origin || "*",
    allowHeaders: [
      "X-Custom-Header",
      "Upgrade-Insecure-Requests",
      "Application-Type",
      "Authorization",
      "Content-Type",
    ],
    allowMethods: ["POST", "GET", "OPTIONS"],
    exposeHeaders: ["Content-Length", "X-Kuma-Revision", "Content-Type"],
    maxAge: 600,
    credentials: true,
  }),
);

void redisClient.connect().catch((error: unknown) => {
  console.error("Redis connection failed:", error);
});

app.use(logger());

app.route("/user", userRouter);
app.route("/settings", settingsRouter);
app.route("/openrouter", openRouterRoute);

app.get("/health", (c) => c.json({ status: "ok", service: "asc-proxy" }));

export default {
  port: Number(process.env.PORT || 3002),
  fetch: app.fetch,
};
