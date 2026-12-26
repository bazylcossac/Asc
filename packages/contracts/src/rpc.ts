import { hasOnlyKeys, isRecord, isRequestId } from "./security.ts";
import {
  parseDesktopStatus,
  parsePreferences,
  parsePreferencesChange,
  type DesktopStatus,
  type Preferences,
} from "./desktop.ts";
import type { DescribeRequest, DescribeResponse } from "./index.ts";
import { parseAccountSettings, type WindowSettings } from "./settings.ts";

export const PROTOCOL_VERSION = 1;
export const RPC = {
  HELLO: "asc.hello",
  OPEN_CONNECTION: "asc.connection.open",
  WEBSITE_SIGNED_IN: "asc.website.signed-in",
  AUTH_STATUS: "asc.auth.status",
  START_PAIRING: "asc.connection.start",
  START_TAB_PAIRING: "asc.connection.start-tab",
  COMPLETE_PAIRING: "asc.connection.complete",
  CONNECTION_STATUS: "asc.connection.status",
  DISCONNECT: "asc.connection.disconnect",
  CAPTURE: "asc.capture",
  DESCRIBE: "asc.describe",
  MAINTENANCE: "asc.maintenance",
  PREFERENCES: "asc.preferences",
  SET_PREFERENCES: "asc.preferences.set",
  DESKTOP_STATUS: "asc.desktop.status",
  SETTINGS: "asc.settings",
} as const;
export type RpcType = (typeof RPC)[keyof typeof RPC];
export type RpcErrorCode =
  | "INVALID_REQUEST"
  | "FORBIDDEN"
  | "TIMEOUT"
  | "BUSY"
  | "NOT_CONNECTED"
  | "PAIRING_FAILED"
  | "AUTH_WINDOW_CLOSED"
  | "AUTH_WINDOW_LOAD_FAILED"
  | "AUTH_WINDOW_FAILED"
  | "AUTH_TIMEOUT"
  | "CALLBACK_REJECTED"
  | "PAIRING_NETWORK_ERROR"
  | "PAIRING_EXCHANGE_FAILED"
  | "PAIRING_STORAGE_FAILED"
  | "DESKTOP_NOT_INSTALLED"
  | "DESKTOP_PENDING"
  | "DESKTOP_UNAVAILABLE"
  | "DASHBOARD_OFF"
  | "SERVICE_UNAVAILABLE";
export const RPC_ERRORS: Record<RpcErrorCode, string> = {
  INVALID_REQUEST:
    "The extension received an invalid request. Reload the page and extension.",
  FORBIDDEN: "This operation is not allowed from this page.",
  TIMEOUT: "The request timed out. Please try again.",
  BUSY: "A connection is already in progress.",
  NOT_CONNECTED: "Connect your Asc account in the extension's account page.",
  PAIRING_FAILED:
    "Connection was cancelled or could not be verified. Please try again.",
  AUTH_WINDOW_CLOSED: "The browser closed the authorization window before returning a result.",
  AUTH_WINDOW_LOAD_FAILED: "The browser could not load or complete the authorization page.",
  AUTH_WINDOW_FAILED: "The browser did not return an authorization result to Asc.",
  AUTH_TIMEOUT: "The authorization window did not return a result within five minutes.",
  CALLBACK_REJECTED: "The browser returned an unexpected authorization callback. No session was saved.",
  PAIRING_NETWORK_ERROR: "Asc received the authorization result but could not contact the API.",
  PAIRING_EXCHANGE_FAILED: "The API rejected the authorization code or is unavailable.",
  PAIRING_STORAGE_FAILED: "The session could not be saved in the extension's private storage.",
  DESKTOP_NOT_INSTALLED:
    "Asc Desktop was not found. Install it on this computer and open it once.",
  DESKTOP_PENDING:
    "Chrome is still turning on the connection to Asc Desktop. Try again in half a minute.",
  DESKTOP_UNAVAILABLE:
    "Asc Desktop did not respond. Open the app and try again.",
  DASHBOARD_OFF:
    "The dashboard is not allowed to use Asc Desktop. Turn it on in the extension's settings.",
  SERVICE_UNAVAILABLE: "Asc is unavailable. Please try again later.",
};
export interface ConnectionStatus {
  connected: boolean;
  accountLabel?: string;
}
export interface RpcResults {
  [RPC.HELLO]: { installed: true; version: string };
  [RPC.OPEN_CONNECTION]: { opened: true };
  [RPC.WEBSITE_SIGNED_IN]: { received: true };
  [RPC.AUTH_STATUS]: { authenticated: boolean };
  [RPC.START_PAIRING]: ConnectionStatus;
  [RPC.START_TAB_PAIRING]: { opened: true };
  [RPC.COMPLETE_PAIRING]: { connected: true };
  [RPC.CONNECTION_STATUS]: ConnectionStatus;
  [RPC.DISCONNECT]: { connected: false };
  [RPC.CAPTURE]: { dataUrl: string };
  [RPC.DESCRIBE]: DescribeResponse;
  [RPC.MAINTENANCE]: { maintenanceMode: boolean };
  [RPC.PREFERENCES]: Preferences;
  [RPC.SET_PREFERENCES]: Preferences;
  [RPC.DESKTOP_STATUS]: DesktopStatus;
  /** What the account says about the window on a page. Empty without an account. */
  [RPC.SETTINGS]: WindowSettings;
}
export interface RpcRequest {
  protocolVersion: typeof PROTOCOL_VERSION;
  requestId: string;
  type: RpcType;
  payload?: DescribeRequest | { redirectUrl: string } | Partial<Preferences>;
}
export type RpcResponse = {
  protocolVersion: typeof PROTOCOL_VERSION;
  requestId: string;
  type: RpcType;
} & ({ ok: true; result: unknown } | { ok: false; error: RpcErrorCode });

export function parseDescribeRequest(
  value: unknown,
): DescribeRequest | undefined {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ["query", "imageUrls", "websiteUrl"]) ||
    typeof value.query !== "string" ||
    !value.query.trim() ||
    value.query.length > 8000 ||
    !Array.isArray(value.imageUrls) ||
    value.imageUrls.length > 4
  )
    return;
  let total = 0;
  for (const image of value.imageUrls) {
    if (
      typeof image !== "string" ||
      image.length > 7_000_000 ||
      !/^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(image)
    )
      return;
    total += image.length;
  }
  if (total > 14_000_000) return;
  if (value.websiteUrl !== undefined) {
    if (typeof value.websiteUrl !== "string" || value.websiteUrl.length > 2048)
      return;
    try {
      const url = new URL(value.websiteUrl);
      if (
        !["https:", "http:"].includes(url.protocol) ||
        url.username ||
        url.password
      )
        return;
    } catch {
      return;
    }
  }
  return {
    query: value.query.trim(),
    imageUrls: value.imageUrls,
    websiteUrl: value.websiteUrl as string | undefined,
  };
}

export function parseRpcRequest(value: unknown): RpcRequest | undefined {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ["protocolVersion", "requestId", "type", "payload"]) ||
    value.protocolVersion !== PROTOCOL_VERSION ||
    !isRequestId(value.requestId) ||
    !Object.values(RPC).includes(value.type as RpcType)
  )
    return;
  if (value.type === RPC.DESCRIBE) {
    const payload = parseDescribeRequest(value.payload);
    if (!payload) return;
    return {
      protocolVersion: PROTOCOL_VERSION,
      requestId: value.requestId,
      type: RPC.DESCRIBE,
      payload,
    };
  }
  if (value.type === RPC.COMPLETE_PAIRING) {
    if (!isRecord(value.payload) || !hasOnlyKeys(value.payload, ["redirectUrl"]) ||
      typeof value.payload.redirectUrl !== "string" || value.payload.redirectUrl.length > 1024) return;
    return {
      protocolVersion: PROTOCOL_VERSION,
      requestId: value.requestId,
      type: RPC.COMPLETE_PAIRING,
      payload: { redirectUrl: value.payload.redirectUrl },
    };
  }
  if (value.type === RPC.SET_PREFERENCES) {
    const payload = parsePreferencesChange(value.payload);
    if (!payload) return;
    return {
      protocolVersion: PROTOCOL_VERSION,
      requestId: value.requestId,
      type: RPC.SET_PREFERENCES,
      payload,
    };
  }
  if (value.payload !== undefined) return;
  return {
    protocolVersion: PROTOCOL_VERSION,
    requestId: value.requestId,
    type: value.type as RpcType,
  };
}

function validResult(type: RpcType, value: unknown): boolean {
  if (!isRecord(value)) return false;
  switch (type) {
    case RPC.HELLO:
      return (
        hasOnlyKeys(value, ["installed", "version"]) &&
        value.installed === true &&
        typeof value.version === "string" &&
        value.version.length <= 32
      );
    case RPC.OPEN_CONNECTION:
    case RPC.START_TAB_PAIRING:
      return hasOnlyKeys(value, ["opened"]) && value.opened === true;
    case RPC.COMPLETE_PAIRING:
      return hasOnlyKeys(value, ["connected"]) && value.connected === true;
    case RPC.WEBSITE_SIGNED_IN:
      return hasOnlyKeys(value, ["received"]) && value.received === true;
    case RPC.AUTH_STATUS:
      return (
        hasOnlyKeys(value, ["authenticated"]) &&
        typeof value.authenticated === "boolean"
      );
    case RPC.START_PAIRING:
    case RPC.CONNECTION_STATUS:
      return (
        hasOnlyKeys(value, ["connected", "accountLabel"]) &&
        typeof value.connected === "boolean" &&
        (value.accountLabel === undefined ||
          (typeof value.accountLabel === "string" &&
            value.accountLabel.length <= 254))
      );
    case RPC.DISCONNECT:
      return hasOnlyKeys(value, ["connected"]) && value.connected === false;
    case RPC.CAPTURE:
      return (
        hasOnlyKeys(value, ["dataUrl"]) &&
        typeof value.dataUrl === "string" &&
        value.dataUrl.startsWith("data:image/png;base64,") &&
        value.dataUrl.length <= 20_000_000
      );
    case RPC.DESCRIBE:
      return (
        hasOnlyKeys(value, ["message"]) &&
        isRecord(value.message) &&
        hasOnlyKeys(value.message, ["content"]) &&
        typeof value.message.content === "string" &&
        value.message.content.length <= 1_000_000
      );
    case RPC.MAINTENANCE:
      return (
        hasOnlyKeys(value, ["maintenanceMode"]) &&
        typeof value.maintenanceMode === "boolean"
      );
    case RPC.PREFERENCES:
    case RPC.SET_PREFERENCES:
      return !!parsePreferences(value);
    case RPC.DESKTOP_STATUS:
      return !!parseDesktopStatus(value);
    case RPC.SETTINGS:
      return (
        hasOnlyKeys(value, ["theme", "nextCapture", "places"]) &&
        !!parseAccountSettings(value)
      );
  }
}

export function parseRpcResponse(
  request: RpcRequest,
  value: unknown,
): RpcResponse | undefined {
  if (
    !isRecord(value) ||
    value.protocolVersion !== PROTOCOL_VERSION ||
    value.requestId !== request.requestId ||
    value.type !== request.type
  )
    return;
  if (
    value.ok === true &&
    hasOnlyKeys(value, [
      "protocolVersion",
      "requestId",
      "type",
      "ok",
      "result",
    ]) &&
    validResult(request.type, value.result)
  ) {
    return value as unknown as RpcResponse;
  }
  if (
    value.ok === false &&
    hasOnlyKeys(value, [
      "protocolVersion",
      "requestId",
      "type",
      "ok",
      "error",
    ]) &&
    typeof value.error === "string" &&
    Object.hasOwn(RPC_ERRORS, value.error)
  )
    return value as unknown as RpcResponse;
}

export function rpcResponse(request: RpcRequest, result: unknown): RpcResponse {
  if (!validResult(request.type, result))
    return rpcError(request, "SERVICE_UNAVAILABLE");
  return {
    protocolVersion: PROTOCOL_VERSION,
    requestId: request.requestId,
    type: request.type,
    ok: true,
    result,
  };
}
export function rpcError(
  request: RpcRequest,
  error: RpcErrorCode,
): RpcResponse {
  return {
    protocolVersion: PROTOCOL_VERSION,
    requestId: request.requestId,
    type: request.type,
    ok: false,
    error,
  };
}
