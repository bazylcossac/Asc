import { expect, test } from "bun:test";
import { handleAuthenticationRequest } from "../../website/utils/auth-handler";

test("auth infrastructure exceptions become non-cacheable 503s without secrets or stack traces", async () => {
  const response = await handleAuthenticationRequest(
    new Request("https://asc.example/api/auth/get-session"),
    async () => {
      throw new Error("password=database-secret token=oauth-secret");
    },
  );
  expect(response.status).toBe(503);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const body = await response.text();
  expect(body).not.toContain("database-secret");
  expect(body).not.toContain("oauth-secret");
  expect(body).not.toContain("Error:");
});

test("the wrapper preserves OAuth redirect and Set-Cookie responses without rewriting them", async () => {
  const original = new Response(null, {
    status: 302,
    headers: {
      location: "https://asc.example/dashboard",
      "set-cookie": "test-session=opaque; HttpOnly; Secure",
    },
  });
  const response = await handleAuthenticationRequest(
    new Request("https://asc.example/api/auth/callback/google"),
    async () => original,
  );
  expect(response).toBe(original);
  expect(response.status).toBe(302);
  expect(response.headers.get("set-cookie")).toContain("HttpOnly");
});

test("provider 5xx bodies never reach the browser", async () => {
  const response = await handleAuthenticationRequest(
    new Request("https://asc.example/api/auth/get-session"),
    async () => new Response("token=private-provider-token", { status: 500 }),
  );
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain("private-provider-token");
});
