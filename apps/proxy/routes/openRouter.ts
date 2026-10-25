import { OpenRouter } from "@openrouter/sdk";
import { Hono } from "hono";
import type { ChatResult } from "@openrouter/sdk/models";
import type { DescribeRequest, DescribeResponse } from "@asc/contracts";
import { getPayload } from "../utils";

const GPT_MODEL = "openai/gpt-5";

type SendChat = (payload: Awaited<ReturnType<typeof getPayload>>) => Promise<{
  choices: { message: { content?: ChatResult["choices"][number]["message"]["content"] } }[];
}>;

function isWebUrl(value: string): boolean {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

function parseRequest(value: unknown): DescribeRequest | null {
  if (typeof value !== "object" || value === null) return null;
  const body = value as Record<string, unknown>;
  if (typeof body.query !== "string" || !body.query.trim()) return null;

  // Accept the old single-image request while clients upgrade.
  const imageUrls = body.imageUrls ?? (body.dataUrl ? [body.dataUrl] : []);
  if (!Array.isArray(imageUrls) || !imageUrls.every((url) =>
    typeof url === "string" &&
    (/^data:image\/(png|jpe?g|webp);base64,.+$/s.test(url) || isWebUrl(url)),
  )) return null;
  if (body.websiteUrl !== undefined &&
      (typeof body.websiteUrl !== "string" || !isWebUrl(body.websiteUrl))) return null;

  return { query: body.query.trim(), imageUrls, websiteUrl: body.websiteUrl as string | undefined };
}

export function createOpenRouterRoute(send: SendChat) {
  return new Hono().post("/describe", async (c) => {
    const request = parseRequest(await c.req.json<unknown>().catch(() => null));
    if (!request) {
      return c.json({ error: "A query, valid imageUrls and an optional HTTP(S) websiteUrl are required" }, 400);
    }

    const payload = await getPayload(GPT_MODEL, request.query, request.imageUrls, request.websiteUrl);
    const result = await send(payload);
    const messageContent = result.choices[0]?.message.content;
    const content = typeof messageContent === "string"
      ? messageContent
      : messageContent?.filter((item) => item.type === "text").map((item) => item.text).join("\n");
    if (!content) return c.json({ error: "The model returned no text response" }, 502);

    return c.json({ message: { content } } satisfies DescribeResponse);
  });
}

const openRouterSDK = new OpenRouter({ apiKey: process.env.OPEN_ROUTER_API_KEY });
export default createOpenRouterRoute((payload) => openRouterSDK.chat.send({ chatRequest: payload }));
