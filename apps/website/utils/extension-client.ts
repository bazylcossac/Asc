import {
  createRpcClient,
  isExtensionId,
  RPC,
  pairingCallbackCode,
  getRedirectExtensionId,
  isDesktopRedirect,
  type PairingRequest,
  type RpcRequest,
} from "@asc/contracts";

interface WebsiteRuntime {
  lastError?: { message?: string };
  sendMessage: (
    extensionId: string,
    request: RpcRequest,
    callback: (response: unknown) => void,
  ) => void;
}

export function createWebsiteExtensionClient(
  runtime: WebsiteRuntime | undefined,
  extensionId: string,
) {
  return createRpcClient((request, reply) => {
    if (!runtime || !isExtensionId(extensionId))
      return reply(undefined, "Unavailable");
    runtime.sendMessage(extensionId, request, (response) =>
      reply(response, runtime.lastError?.message),
    );
  });
}

export function websiteExtensionClient(extensionId = process.env.NEXT_PUBLIC_ASC_EXTENSION_ID ?? "") {
  const runtime = (
    globalThis as typeof globalThis & { chrome?: { runtime?: WebsiteRuntime } }
  ).chrome?.runtime;
  return createWebsiteExtensionClient(
    runtime,
    extensionId,
  );
}

/** Only the single-use code crosses this channel; session credentials stay in the worker. */
export async function completeExtensionConnection(request: PairingRequest, redirectUrl: string) {
  if (request.transport !== "tab" || !pairingCallbackCode(redirectUrl, request.redirectUri, request.state))
    throw new Error("Invalid authorization result");
  const extensionId = getRedirectExtensionId(request.redirectUri);
  if (!extensionId) throw new Error("Invalid extension");
  return websiteExtensionClient(extensionId)(RPC.COMPLETE_PAIRING, { redirectUrl }, { timeoutMs: 30_000 });
}

export const detectExtension = (signal?: AbortSignal) =>
  websiteExtensionClient()(RPC.HELLO, undefined, { signal, timeoutMs: 3000 });
export const openExtensionConnection = (extensionId?: string) =>
  websiteExtensionClient(extensionId)(RPC.OPEN_CONNECTION, undefined, { timeoutMs: 5000 });
export const notifyExtensionSignedIn = () =>
  websiteExtensionClient()(RPC.WEBSITE_SIGNED_IN, undefined, {
    timeoutMs: 5000,
  });

export function safeReturnTo(value: string | null): string {
  if (
    !value ||
    value.length > 2048 ||
    !value.startsWith("/") ||
    value.startsWith("//")
  )
    return "/dashboard";
  let url: URL;
  try {
    url = new URL(value, "https://asc.invalid");
  } catch {
    return "/dashboard";
  }
  return url.origin === "https://asc.invalid" &&
    (url.pathname === "/connect" ||
      url.pathname === "/dashboard" ||
      url.pathname.startsWith("/dashboard/"))
    ? url.pathname + url.search
    : "/dashboard";
}

/**
 * Asc Desktop and the dashboard are separate apps with one kind of account. A sign-in that
 * the app started ends in the app, so the dashboard and the extension have no part in it.
 */
export function isDesktopSignIn(returnTo: string): boolean {
  const url = new URL(returnTo, "https://asc.invalid");
  return (
    url.pathname === "/connect" &&
    isDesktopRedirect(url.searchParams.get("redirectUri"))
  );
}
