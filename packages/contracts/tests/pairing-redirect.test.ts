import { describe, expect, test } from "bun:test";
import {
  getRedirectExtensionId,
  isAllowedRedirect,
  isDesktopRedirect,
  parsePairingExchange,
  parsePairingRequest,
  randomProof,
} from "../src/security";

const extensionId = "opcbaofhpogfmkmpmoaegbdifcepmicb";

describe("Identity API callback allowlist", () => {
  for (const domain of ["chromiumapp.org", "ch40m1umapp.qjz9zk"]) {
    const redirectUri = `https://${extensionId}.${domain}/callback`;
    test(`accepts the exact ${domain} callback through request and exchange`, () => {
      expect(getRedirectExtensionId(redirectUri)).toBe(extensionId);
      expect(parsePairingRequest({ state: randomProof(), codeChallenge: randomProof(), redirectUri })?.redirectUri).toBe(redirectUri);
      expect(parsePairingExchange({ code: randomProof(), codeVerifier: randomProof(), deviceId: crypto.randomUUID(), redirectUri })?.redirectUri).toBe(redirectUri);
    });

    test(`rejects lookalikes and ambiguous ${domain} callbacks`, () => {
      for (const invalid of [
        `http://${extensionId}.${domain}/callback`,
        `https://${extensionId}.${domain}.evil.example/callback`,
        `https://${extensionId}.${domain}@evil.example/callback`,
        `https://evil.example@${extensionId}.${domain}/callback`,
        `https://${extensionId}.${domain}:443/callback`,
        `https://prefix.${extensionId}.${domain}/callback`,
        `https://${extensionId}.${domain}/callback/`,
        `https://${extensionId}.${domain}/callback?extra=1`,
        `https://${extensionId}.${domain}/callback#fragment`,
        `https://${extensionId}.${domain}/callback\n`,
        `https://${"z".repeat(32)}.${domain}/callback`,
      ]) {
        expect(getRedirectExtensionId(invalid)).toBeUndefined();
        expect(parsePairingRequest({ state: randomProof(), codeChallenge: randomProof(), redirectUri: invalid })).toBeUndefined();
        expect(parsePairingExchange({ code: randomProof(), codeVerifier: randomProof(), deviceId: crypto.randomUUID(), redirectUri: invalid })).toBeUndefined();
      }
    });
  }
});

describe("Asc Desktop loopback callback", () => {
  const request = (redirectUri: string) => ({ state: randomProof(), codeChallenge: randomProof(), redirectUri });
  const exchange = (redirectUri: string) => ({ code: randomProof(), codeVerifier: randomProof(), deviceId: crypto.randomUUID(), redirectUri });

  test("accepts any unprivileged port without an extension ID", () => {
    for (const port of [1024, 49152, 65535]) {
      const redirectUri = `http://127.0.0.1:${port}/callback`;
      expect(parsePairingRequest(request(redirectUri))?.redirectUri).toBe(redirectUri);
      expect(parsePairingExchange(exchange(redirectUri))?.redirectUri).toBe(redirectUri);
      expect(isAllowedRedirect(redirectUri, [])).toBe(true);
    }
    expect(isAllowedRedirect(`https://${extensionId}.chromiumapp.org/callback`, [])).toBe(false);
  });

  test("rejects other hosts, ports, paths and the extension's tab transport", () => {
    for (const invalid of [
      "http://127.0.0.1/callback",
      "http://127.0.0.1:80/callback",
      "http://127.0.0.1:1023/callback",
      "http://127.0.0.1:65536/callback",
      "http://127.0.0.1:049152/callback",
      "https://127.0.0.1:49152/callback",
      "http://localhost:49152/callback",
      "http://127.0.0.1.evil.example:49152/callback",
      "http://127.0.0.1:49152@evil.example/callback",
      "http://127.0.0.1:49152/callback/",
      "http://127.0.0.1:49152/callback?next=evil",
      "http://127.0.0.1:49152/callback#x",
      "http://127.0.0.1:49152/callback\n",
    ]) {
      expect(isDesktopRedirect(invalid)).toBe(false);
      expect(isAllowedRedirect(invalid, [extensionId])).toBe(false);
      expect(parsePairingRequest(request(invalid))).toBeUndefined();
      expect(parsePairingExchange(exchange(invalid))).toBeUndefined();
    }
    expect(parsePairingRequest({ ...request("http://127.0.0.1:49152/callback"), transport: "tab" })).toBeUndefined();
  });
});
