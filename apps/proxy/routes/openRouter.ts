import { OpenRouter } from "@openrouter/sdk";
import { Hono } from "hono";
import type { ChatResult } from "@openrouter/sdk/models";
import { parseDescribeRequest, type DescribeResponse } from "@asc/contracts";
import { getPayload } from "../utils";

const GPT_MODEL = "openai/gpt-5";

type SendChat = (payload: Awaited<ReturnType<typeof getPayload>>) => Promise<{
  choices: {
    message: { content?: ChatResult["choices"][number]["message"]["content"] };
  }[];
}>;

export function createOpenRouterRoute(send: SendChat) {
  return new Hono().post("/describe", async (c) => {
    const request = parseDescribeRequest(
      await c.req.json<unknown>().catch(() => null),
    );
    if (!request) {
      return c.json(
        {
          error:
            "A query, valid imageUrls and an optional HTTP(S) websiteUrl are required",
        },
        400,
      );
    }

    const payload = await getPayload(
      GPT_MODEL,
      request.query,
      request.imageUrls,
      request.websiteUrl,
    );
    const result = await send(payload);
    const messageContent = result.choices[0]?.message.content;
    const content =
      typeof messageContent === "string"
        ? messageContent
        : messageContent
            ?.filter((item) => item.type === "text")
            .map((item) => item.text)
            .join("\n");
    if (!content)
      return c.json({ error: "The model returned no text response" }, 502);

    return c.json({ message: { content } } satisfies DescribeResponse);
  });
}

const openRouterSDK = new OpenRouter({
  apiKey: process.env.OPEN_ROUTER_API_KEY,
});
export default createOpenRouterRoute((payload) =>
  openRouterSDK.chat.send({ chatRequest: payload }),
);
