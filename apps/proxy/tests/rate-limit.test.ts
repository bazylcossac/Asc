import { afterEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import app from "../app";
import { addressOf, createCounter, limitAddress } from "../lib/rate-limit";

const { VERCEL } = process.env;
afterEach(() => {
  if (VERCEL === undefined) delete process.env.VERCEL;
  else process.env.VERCEL = VERCEL;
});

describe("rate limits", () => {
  test("count each caller apart and start again after the window", () => {
    let time = 0;
    const count = createCounter(2, 1000, () => time);
    expect([count("a"), count("a"), count("a"), count("b")]).toEqual([0, 0, 1, 0]);
    time = 1000;
    expect(count("a")).toBe(0);
  });

  test("do not keep every address that ever came", () => {
    const count = createCounter(1, 1000, () => 0);
    expect(count("first")).toBe(0);
    expect(count("first")).toBe(1);
    for (let index = 0; index < 10_000; index++) count(`other ${index}`);
    expect(count("first")).toBe(0);
  });

  const address = async (headers: Record<string, string>, direct?: string) => {
    const seen = new Hono().get("/", (c) => c.text(addressOf(c)));
    const server = direct && { requestIP: () => ({ address: direct }) };
    return (await seen.request("/", { headers }, server || {})).text();
  };

  test("trust the address in a header only behind Vercel", async () => {
    delete process.env.VERCEL;
    expect(await address({ "x-forwarded-for": "1.1.1.1", "x-real-ip": "1.1.1.1" }, "9.9.9.9")).toBe("9.9.9.9");
    expect(await address({ "x-forwarded-for": "1.1.1.1" })).toBe("unknown");
    process.env.VERCEL = "1";
    expect(await address({ "x-real-ip": "1.1.1.1" })).toBe("1.1.1.1");
    expect(await address({ "x-forwarded-for": "2.2.2.2, 3.3.3.3" })).toBe("2.2.2.2");
  });

  test("take an IPv6 network for one caller", async () => {
    const all = ["2001:db8:1:2::1", "2001:0db8:0001:0002:ffff:1:2:3", "2001:db8:1:3::1", "::1"];
    expect(await Promise.all(all.map((direct) => address({}, direct)))).toEqual([
      "2001:db8:1:2",
      "2001:db8:1:2",
      "2001:db8:1:3",
      "0:0:0:0",
    ]);
  });

  test("answer with the time to wait and let preflights through", async () => {
    const limited = new Hono().use("/*", limitAddress(1)).get("/", (c) => c.text("ok"));
    expect((await limited.request("/")).status).toBe(200);
    const refused = await limited.request("/");
    expect([refused.status, Number(refused.headers.get("Retry-After")) > 0]).toEqual([429, true]);
    expect((await limited.request("/", { method: "OPTIONS" })).status).not.toBe(429);
  });
});

test("the website serves no route that costs money", async () => {
  for (const path of ["/openrouter/describe", "/user/%2e%2e/openrouter/describe", "/user/../openrouter/describe"])
    expect((await app.request(path, { method: "POST" })).status).toBe(404);
  expect((await app.request("/user/session")).status).toBe(401);
});
