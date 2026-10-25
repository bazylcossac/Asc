/** Shared website/extension protocol. Keep wire values stable across upgrades. */
export const EXTENSION_MESSAGES = {
  PING_EXTENSION: "PING_EXTENSION",
  EXTENSION_READY: "EXTENSION_READY",
  EXTENSION_ERROR: "EXTENSION_ERROR",
  EXTENSION_PAIRED: "EXTENSION_PAIRED",
  EXTENSION_SETUP: "EXTENSION_SETUP",
  USER: {
    USER_SETTINGS: "USER_SETTINGS",
    USER_SETTINGS_RESPONSE: "USER_SETTINGS_RESPONSE",
    USER_SETTINGS_UPDATE: "USER_SETTINGS_UPDATE",
  },
} as const;

export const CAPTURE_TAB = "CAPTURE_TAB";

/** JSON contract used by the extension and proxy for image questions. */
export interface DescribeRequest {
  query: string;
  imageUrls: string[];
  websiteUrl?: string;
}

export interface DescribeResponse {
  message: { content: string };
}

export interface SetupConnectionResponse {
  accessToken: string;
  refreshToken: string;
  expireIn: number;
  sessionId: string;
}

export type ExtensionSetupResult =
  | { ok: true; deviceId: string; sessionId: string }
  | { ok: false; error: string };
