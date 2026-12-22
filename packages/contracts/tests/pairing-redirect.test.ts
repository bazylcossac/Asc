import { describe, expect, test } from "bun:test";
import {
  getRedirectExtensionId,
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
