import { expect, mock, test } from "bun:test";
import { api, type ApiRequestMessage, type ApiResponseMessage } from "../src/lib/messaging";
import { createOpenRouterRoute } from "../../proxy/routes/openRouter";
import type { DescribeRequest, DescribeResponse } from "@asc/contracts";

test("image questions travel through the service worker and the proxy JSON API", async () => {
  const previousChrome = Object.getOwnPropertyDescriptor(globalThis, "chrome");
  const previousFetch = globalThis.fetch;
  type Listener = (message: ApiRequestMessage, sender: unknown, respond: (response: ApiResponseMessage) => void) => void;
  let listener: Listener | undefined;
  const backend = createOpenRouterRoute(async () => ({ choices: [{ message: { content: "Image description" } }] }));
  const request = mock<(url: string, options: RequestInit) => Promise<Response>>(
    async (url, options) => backend.request(new URL(url).pathname.replace("/openrouter", ""), options),
  );
  Object.defineProperty(globalThis, "fetch", { configurable: true, value: request });
  Object.defineProperty(globalThis, "chrome", {
    configurable: true,
    value: {
      runtime: {
        onMessage: { addListener: (handler: Listener) => { listener = handler; } },
        sendMessage: (message: ApiRequestMessage, respond: (response: ApiResponseMessage) => void) => listener?.(message, {}, respond),
      },
    },
  });
  try {
    await import("../src/background/service-worker");
    const question: DescribeRequest = { query: "Describe", imageUrls: ["data:image/png;base64,aW1hZ2U="] };
    const result = await api.post<DescribeResponse>("/openrouter/describe", question);
    expect(result.message.content).toBe("Image description");
    expect(request).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(request.mock.calls[0]?.[1].body))).toEqual(question);
  } finally {
    Object.defineProperty(globalThis, "fetch", { configurable: true, value: previousFetch, writable: true });
    if (previousChrome) Object.defineProperty(globalThis, "chrome", previousChrome);
    else Reflect.deleteProperty(globalThis, "chrome");
  }
});
