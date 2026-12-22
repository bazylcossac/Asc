import { describe, expect, mock, test } from "bun:test";
import { createOpenRouterRoute } from "../routes/openRouter";
import { createSettingsRouter } from "../routes/settings";
import type { DescribeRequest, DescribeResponse } from "@asc/contracts";

const image = "data:image/png;base64,aW1hZ2U=";
const post = (body: unknown) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

describe("image questions", () => {
  test("accepts the extension contract, forwards every image and returns JSON text", async () => {
    const send = mock<Parameters<typeof createOpenRouterRoute>[0]>(
      async () => ({
        choices: [{ message: { content: "The answer" } }],
      }),
    );
    const route = createOpenRouterRoute(send);
    const request: DescribeRequest = {
      query: "  Describe these  ",
      imageUrls: [image, image],
      websiteUrl: "https://example.com/page",
    };
    const response = await route.request("/describe", post(request));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    const result = (await response.json()) as DescribeResponse;
    expect(result.message.content).toBe("The answer");
    const payload = send.mock.calls[0]?.[0];
    expect(payload?.stream).toBe(false);
    expect(payload?.messages[0]?.content).toEqual([
      {
        type: "text",
        text: "Describe these\n\nWebsite reference: https://example.com/page",
      },
      { type: "image_url", imageUrl: { url: image } },
      { type: "image_url", imageUrl: { url: image } },
    ]);
  });

  test("rejects the removed legacy dataUrl contract before inference", async () => {
    const send = mock<Parameters<typeof createOpenRouterRoute>[0]>(
      async () => ({
        choices: [{ message: { content: "ok" } }],
      }),
    );
    const response = await createOpenRouterRoute(send).request(
      "/describe",
      post({ query: "Hi", dataUrl: image }),
    );
    expect(response.status).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });

  test("rejects malformed requests before calling the model", async () => {
    const send = mock(async () => ({ choices: [] }));
    const route = createOpenRouterRoute(send);
    for (const body of [
      null,
      [],
      {},
      { query: " " },
      { query: "x", imageUrls: "bad" },
      { query: "x", imageUrls: [null] },
      { query: "x", imageUrls: ["file:///secret"] },
      { query: "x", websiteUrl: "javascript:alert(1)" },
    ]) {
      expect((await route.request("/describe", post(body))).status).toBe(400);
    }
    expect(
      (await route.request("/describe", { ...post(null), body: "{" })).status,
    ).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });

  test("handles structured text and empty model responses", async () => {
    const route = createOpenRouterRoute(async () => ({
      choices: [
        {
          message: {
            content: [
              { type: "text", text: "Hello" },
              { type: "text", text: "world" },
            ],
          },
        },
      ],
    }));
    expect(
      await (
        await route.request("/describe", post({ query: "Hi", imageUrls: [] }))
      ).json(),
    ).toEqual({ message: { content: "Hello\nworld" } });
    expect(
      (
        await createOpenRouterRoute(async () => ({ choices: [] })).request(
          "/describe",
          post({ query: "Hi", imageUrls: [] }),
        )
      ).status,
    ).toBe(502);
  });
});

describe("maintenance cache", () => {
  test("preserves false, caches it and refreshes after 15 minutes", async () => {
    let timestamp = 0;
    let value = false;
    const read = mock(async () => value);
    const route = createSettingsRouter(read, () => timestamp);
    expect(await (await route.request("/maintenance")).json()).toEqual({
      maintenanceMode: false,
    });
    value = true;
    timestamp = 15 * 60 * 1000 - 1;
    expect(await (await route.request("/maintenance")).json()).toEqual({
      maintenanceMode: false,
    });
    expect(read).toHaveBeenCalledTimes(1);
    timestamp++;
    expect(await (await route.request("/maintenance")).json()).toEqual({
      maintenanceMode: true,
    });
    expect(read).toHaveBeenCalledTimes(2);
  });

  test("uses maintenance mode when no settings row exists", async () => {
    const route = createSettingsRouter(async () => null);
    expect(await (await route.request("/maintenance")).json()).toEqual({
      maintenanceMode: true,
    });
  });
});
