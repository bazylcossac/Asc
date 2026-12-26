export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function hasOnlyKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

export const isRequestId = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );

export const isExtensionId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-p]{32}$/.test(value);

export function parseWebOrigin(value: string, allowLocalhost = false): string {
  const url = new URL(value);
  const local =
    allowLocalhost &&
    url.protocol === "http:" &&
    ["localhost", "127.0.0.1"].includes(url.hostname);
  if (
    (!local && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw new Error("Invalid Asc web origin");
  return url.origin;
}

export const isProof = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);

export function randomProof(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export async function hashProof(value: string): Promise<string> {
  return base64Url(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
  );
}

/** Proves that the sender knows the secret, without showing it (HMAC). */
export async function sealProof(secret: string, message: string): Promise<string> {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const algorithm = { name: "HMAC", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("raw", bytes(secret), algorithm, false, ["sign"]);
  return base64Url(new Uint8Array(await crypto.subtle.sign("HMAC", key, bytes(message))));
}

export interface PairingRequest {
  state: string;
  codeChallenge: string;
  redirectUri: string;
  transport?: "tab";
}

export function getRedirectExtensionId(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  // Ungoogled Chromium substitutes this exact Identity API callback domain.
  // Keep both forms anchored: arbitrary hosts, ports and paths must never qualify.
  const match = /^https:\/\/([a-p]{32})\.(?:chromiumapp\.org|ch40m1umapp\.qjz9zk)\/callback$/.exec(value);
  return match?.[0] === value ? match[1] : undefined;
}

/**
 * Asc Desktop listens on a loopback port picked by the system (RFC 8252, section 7.3).
 * The literal address keeps a changed "localhost" entry from redirecting the code.
 */
export function isDesktopRedirect(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})\/callback$/.exec(value);
  return match?.[0] === value && Number(match[1]) >= 1024 && Number(match[1]) <= 65535;
}

/** Any program can use a loopback address, so only extensions are tied to an allowed ID. */
export function isAllowedRedirect(
  value: unknown,
  allowedExtensionIds: readonly string[],
): boolean {
  const extensionId = getRedirectExtensionId(value);
  return extensionId
    ? allowedExtensionIds.includes(extensionId)
    : isDesktopRedirect(value);
}

const isPairingRedirect = (value: unknown): value is string =>
  !!getRedirectExtensionId(value) || isDesktopRedirect(value);

export function parsePairingRequest(
  value: unknown,
): PairingRequest | undefined {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ["state", "codeChallenge", "redirectUri", "transport"]) ||
    !isProof(value.state) ||
    !isProof(value.codeChallenge) ||
    !isPairingRedirect(value.redirectUri) ||
    (value.transport !== undefined &&
      (value.transport !== "tab" || isDesktopRedirect(value.redirectUri)))
  )
    return;
  return {
    state: value.state,
    codeChallenge: value.codeChallenge,
    redirectUri: value.redirectUri,
    ...(value.transport === "tab" ? { transport: "tab" as const } : {}),
  };
}

/** Validate a one-time callback before extracting its code. No URL normalization is trusted. */
export function pairingCallbackCode(value: unknown, redirectUri: string, state: string): string | undefined {
  if (typeof value !== "string" || value.length > 1024 || !isProof(state) || !getRedirectExtensionId(redirectUri)) return;
  try {
    const url = new URL(value);
    const expected = new URL(redirectUri);
    const code = url.searchParams.get("code");
    if (url.origin !== expected.origin || url.pathname !== expected.pathname ||
      url.username || url.password || url.hash ||
      url.searchParams.getAll("state").length !== 1 || url.searchParams.get("state") !== state ||
      url.searchParams.getAll("code").length !== 1 || !isProof(code) ||
      [...url.searchParams.keys()].some((key) => !["state", "code"].includes(key))) return;
    return code;
  } catch { return; }
}

export interface PairingExchange {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  deviceId: string;
  deviceLabel?: string;
}

export function parsePairingExchange(
  value: unknown,
): PairingExchange | undefined {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      "code",
      "codeVerifier",
      "redirectUri",
      "deviceId",
      "deviceLabel",
    ]) ||
    !isProof(value.code) ||
    !isProof(value.codeVerifier) ||
    !isPairingRedirect(value.redirectUri) ||
    !isRequestId(value.deviceId) ||
    (value.deviceLabel !== undefined &&
      (typeof value.deviceLabel !== "string" ||
        !value.deviceLabel.trim() ||
        value.deviceLabel.length > 80 ||
        /[\u0000-\u001f\u007f]/.test(value.deviceLabel)))
  )
    return;
  return value as unknown as PairingExchange;
}

export interface DeviceCredentials {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: number;
  refreshExpiresAt: number;
  sessionId: string;
  accountLabel: string;
}

export function parseDeviceCredentials(
  value: unknown,
): DeviceCredentials | undefined {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      "accessToken",
      "refreshToken",
      "accessExpiresAt",
      "refreshExpiresAt",
      "sessionId",
      "accountLabel",
    ]) ||
    typeof value.accessToken !== "string" ||
    value.accessToken.length < 20 ||
    value.accessToken.length > 4096 ||
    !isProof(value.refreshToken) ||
    !isRequestId(value.sessionId) ||
    typeof value.accountLabel !== "string" ||
    value.accountLabel.length > 254 ||
    typeof value.accessExpiresAt !== "number" ||
    !Number.isSafeInteger(value.accessExpiresAt) ||
    typeof value.refreshExpiresAt !== "number" ||
    !Number.isSafeInteger(value.refreshExpiresAt) ||
    value.accessExpiresAt <= Date.now() ||
    value.refreshExpiresAt < value.accessExpiresAt
  )
    return;
  return value as unknown as DeviceCredentials;
}
