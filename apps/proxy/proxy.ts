import { bodyLimit } from "hono/body-limit";
import app from "./app";
import { getDeviceAuth } from "./lib/device-auth";
import { requireDevice } from "./lib/require-device";
import openRouterRoute from "./routes/openRouter";

/** The server of its own, which also answers questions. The website leaves this part out. */
app.use(
  "/openrouter/*",
  bodyLimit({
    maxSize: 20_000_000,
    onError: (c) => c.json({ error: "Request too large" }, 413),
  }),
);
app.use("/openrouter/*", requireDevice(getDeviceAuth));
app.route("/openrouter", openRouterRoute);

export default { port: Number(process.env.PORT || 3002), fetch: app.fetch };
