import { describe, expect, test } from "bun:test";
import { createIdentityAuthorization, identityRedirectUri } from "../src/background/identity";

const id = "opcbaofhpogfmkmpmoaegbdifcepmicb";
const callback = `https://${id}.chromiumapp.org/callback`;
describe("native Identity API callback", () => {
  test("reads browser errors during the callback and only forwards classified codes", async () => {
    for (const [message, code] of [
      ["The user did not approve access.", "AUTH_WINDOW_CLOSED"],
      ["Authorization page could not be loaded.", "AUTH_WINDOW_LOAD_FAILED"],
      ["unknown error containing secret state and code", "AUTH_WINDOW_FAILED"],
    ]) {
      let inCallback = false;
      const authorize = createIdentityAuthorization((_options, reply) => {
        inCallback = true;
        reply(callback);
        inCallback = false;
      }, () => {
        expect(inCallback).toBe(true);
        return message;
      });
      await expect(authorize("https://asc.example/connect")).rejects.toMatchObject({ code, message: code });
    }
  });
  test("separates an empty callback from success and redacts thrown browser errors", async () => {
    const success = createIdentityAuthorization((options, reply) => {
      expect(options).toEqual({ url: "https://asc.example/connect", interactive: true });
      reply(callback);
    }, () => undefined);
    expect(await success("https://asc.example/connect")).toBe(callback);
    const empty = createIdentityAuthorization((_options, reply) => reply(), () => undefined);
    await expect(empty("https://asc.example/connect")).rejects.toMatchObject({ code: "AUTH_WINDOW_FAILED" });
    const failed = createIdentityAuthorization(() => { throw new Error("private URL and token"); }, () => undefined);
    await expect(failed("https://asc.example/connect")).rejects.toMatchObject({ code: "AUTH_WINDOW_FAILED", message: "AUTH_WINDOW_FAILED" });
  });
  test("uses the native Chromium callback even when the JS binding substitutes its domain", () => {
    expect(identityRedirectUri(id, callback)).toBe(callback);
    expect(identityRedirectUri(id, `https://${id}.ch40m1umapp.qjz9zk/callback`)).toBe(callback);
  });
  test("never normalizes a foreign installation or arbitrary host into an allowed callback", () => {
    for (const invalid of [
      `https://${"b".repeat(32)}.ch40m1umapp.qjz9zk/callback`,
      `https://${id}.chromiumapp.org.evil.example/callback`,
      `https://${id}.ch40m1umapp.qjz9zk/callback?code=fake`,
      `https://${id}.chromiumapp.org/other`,
      `http://${id}.chromiumapp.org/callback`,
    ]) expect(() => identityRedirectUri(id, invalid)).toThrow();
    expect(() => identityRedirectUri("invalid", callback)).toThrow();
  });
});
