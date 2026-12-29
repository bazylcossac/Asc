import {
  RPC,
  parseRpcRequest,
  parseDescribeRequest,
  parsePreferencesChange,
  rpcError,
  rpcResponse,
  type ConnectionStatus,
  type DescribeRequest,
  type DescribeResponse,
  type DesktopStatus,
  type Preferences,
  type RpcResponse,
  type RpcErrorCode,
  type WindowSettings,
} from "@asc/contracts";

import { isFrameUrl } from "../lib/frame";

export interface MessageSender {
  id?: string;
  url?: string;
  origin?: string;
  frameId?: number;
  documentId?: string;
  tab?: { id?: number; windowId?: number; url?: string };
}
export interface RouterDependencies {
  ready: Promise<void>;
  openConnection: () => Promise<void>;
  websiteSignedIn?: () => Promise<void>;
  startPairing: () => Promise<ConnectionStatus>;
  startTabPairing?: () => Promise<{ opened: true }>;
  completePairing?: (redirectUrl: string, sender: MessageSender) => Promise<void>;
  connectionStatus: () => Promise<ConnectionStatus>;
  disconnect: () => Promise<void>;
  capture: (sender: MessageSender) => Promise<string>;
  describe: (request: DescribeRequest) => Promise<DescribeResponse>;
  maintenance: () => Promise<{ maintenanceMode: boolean }>;
  preferences: () => Promise<Preferences>;
  setPreferences: (change: Partial<Preferences>) => Promise<Preferences>;
  desktopStatus: () => Promise<DesktopStatus>;
  settings: () => Promise<WindowSettings>;
}

export class OperationError extends Error {
  readonly code: RpcErrorCode;
  constructor(code: OperationError["code"]) {
    super(code);
    this.code = code;
  }
}

function urlOf(value: string | undefined): URL | undefined {
  try {
    return value ? new URL(value) : undefined;
  } catch {
    return;
  }
}

export function isPrivateExtensionPage(
  sender: MessageSender,
  extensionId: string,
): boolean {
  const url = urlOf(sender.url);
  return (
    sender.id === extensionId &&
    url?.protocol === "chrome-extension:" &&
    url.hostname === extensionId &&
    url.pathname === "/connect.html" &&
    !url.search &&
    !url.hash &&
    sender.tab?.id !== undefined &&
    (sender.origin === undefined ||
      sender.origin === `chrome-extension://${extensionId}`) &&
    sender.frameId === 0
  );
}

/**
 * The window of Asc on a visited page. The script on the page itself may ask for nothing here.
 * A frame that the page made runs no code that could, see `connectPage`.
 */
export function isOverlay(sender: MessageSender, extensionId: string): boolean {
  return (
    sender.id === extensionId &&
    isFrameUrl(sender.url, extensionId) &&
    (sender.origin === undefined ||
      sender.origin === `chrome-extension://${extensionId}`) &&
    typeof sender.frameId === "number" &&
    sender.frameId > 0 &&
    typeof sender.tab?.id === "number" &&
    typeof sender.tab.windowId === "number" &&
    typeof sender.documentId === "string"
  );
}

export function isTrustedWebsite(
  sender: MessageSender,
  webOrigin: string,
): boolean {
  const url = urlOf(sender.url);
  const top = urlOf(sender.tab?.url);
  return (
    sender.id === undefined &&
    url?.origin === webOrigin &&
    !url.username &&
    !url.password &&
    (sender.origin === undefined || sender.origin === webOrigin) &&
    sender.frameId === 0 &&
    typeof sender.tab?.id === "number" &&
    top?.origin === webOrigin
  );
}

/** Only the dashboard itself, not every page of the website, may reach Asc Desktop. */
export function isDashboard(sender: MessageSender, webOrigin: string): boolean {
  return (
    isTrustedWebsite(sender, webOrigin) &&
    /^\/dashboard(\/|$)/.test(urlOf(sender.url)?.pathname ?? "")
  );
}

export function createMessageRouter(
  configuration: { extensionId: string; webOrigin: string; version: string },
  dependencies: RouterDependencies,
) {
  async function handle(
    input: unknown,
    sender: MessageSender,
    external: boolean,
  ): Promise<RpcResponse | undefined> {
    const request = parseRpcRequest(input);
    if (!request) return;
    const privatePage =
      !external && isPrivateExtensionPage(sender, configuration.extensionId);
    const overlay = !external && isOverlay(sender, configuration.extensionId);
    const allowed = external
      ? isTrustedWebsite(sender, configuration.webOrigin) &&
        [RPC.HELLO, RPC.OPEN_CONNECTION, RPC.WEBSITE_SIGNED_IN, RPC.COMPLETE_PAIRING].some(
          (type) => type === request.type,
        )
      : (privatePage || overlay) &&
        request.type !== RPC.COMPLETE_PAIRING &&
        (privatePage ||
          [
            RPC.CAPTURE,
            RPC.DESCRIBE,
            RPC.MAINTENANCE,
            RPC.OPEN_CONNECTION,
            RPC.AUTH_STATUS,
            RPC.PREFERENCES,
            RPC.SET_PREFERENCES,
            RPC.SETTINGS,
          ].some((type) => type === request.type));
    if (!allowed) return rpcError(request, "FORBIDDEN");
    try {
      await dependencies.ready;
      switch (request.type) {
        case RPC.HELLO:
          return rpcResponse(request, {
            installed: true,
            version: configuration.version,
          });
        case RPC.OPEN_CONNECTION:
          await dependencies.openConnection();
          return rpcResponse(request, { opened: true });
        case RPC.WEBSITE_SIGNED_IN:
          // This is a hint from an allowed origin, never proof of authentication.
          await dependencies.websiteSignedIn?.();
          return rpcResponse(request, { received: true });
        case RPC.AUTH_STATUS: {
          const status = await dependencies.connectionStatus();
          return rpcResponse(request, { authenticated: status.connected });
        }
        case RPC.START_PAIRING:
          return rpcResponse(request, await dependencies.startPairing());
        case RPC.START_TAB_PAIRING:
          if (!dependencies.startTabPairing) return rpcError(request, "SERVICE_UNAVAILABLE");
          return rpcResponse(request, await dependencies.startTabPairing());
        case RPC.COMPLETE_PAIRING:
          if (!dependencies.completePairing || !request.payload || !("redirectUrl" in request.payload))
            return rpcError(request, "FORBIDDEN");
          await dependencies.completePairing(request.payload.redirectUrl, sender);
          return rpcResponse(request, { connected: true });
        case RPC.CONNECTION_STATUS:
          return rpcResponse(request, await dependencies.connectionStatus());
        case RPC.DISCONNECT:
          await dependencies.disconnect();
          return rpcResponse(request, { connected: false });
        case RPC.CAPTURE:
          if (!overlay) return rpcError(request, "FORBIDDEN");
          return rpcResponse(request, {
            dataUrl: await dependencies.capture(sender),
          });
        case RPC.DESCRIBE:
          return rpcResponse(
            request,
            await dependencies.describe(parseDescribeRequest(request.payload)!),
          );
        case RPC.MAINTENANCE:
          return rpcResponse(request, await dependencies.maintenance());
        case RPC.PREFERENCES:
          return rpcResponse(request, await dependencies.preferences());
        case RPC.SET_PREFERENCES: {
          const change = parsePreferencesChange(request.payload)!;
          // The window on a visited page may pick a provider, never open the desktop bridge.
          if (
            !privatePage &&
            (change.desktop !== undefined || change.dashboard !== undefined)
          )
            return rpcError(request, "FORBIDDEN");
          return rpcResponse(request, await dependencies.setPreferences(change));
        }
        case RPC.DESKTOP_STATUS:
          return rpcResponse(request, await dependencies.desktopStatus());
        case RPC.SETTINGS:
          return rpcResponse(request, await dependencies.settings());
      }
    } catch (error) {
      return rpcError(
        request,
        error instanceof OperationError ? error.code : "SERVICE_UNAVAILABLE",
      );
    }
  }
  return {
    internal: (input: unknown, sender: MessageSender) =>
      handle(input, sender, false),
    external: (input: unknown, sender: MessageSender) =>
      handle(input, sender, true),
  };
}
