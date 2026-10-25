import { OpenRouter } from "@openrouter/sdk";
import { Hono } from "hono";
import { getPayload } from "../utils";

const GPT_MODEL = "openai/gpt-5";

const openRouter = new Hono();

const openRouterSDK = new OpenRouter({
  apiKey: process.env.OPEN_ROUTER_API_KEY,
});

openRouter.post("/describe", async (c) => {
  // dodac user id i model
  const body = await c.req.json();

  console.log(body.query);

  if (!body.query || !body.dataUrl) {
    return c.json({ error: "userId, message and dataUrl are required" }, 400);
  }

  const payload = await getPayload(GPT_MODEL, body.query, body.dataUrl);

  const result = await openRouterSDK.chat.send({ chatRequest: payload });

  console.log(result.choices[0]?.message);
  return c.json({ message: result.choices[0]?.message });
});

export default openRouter;
