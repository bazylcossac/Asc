import { hasOnlyKeys, isRecord, isRequestId } from "./security.ts";

/** Chrome starts this native messaging host, which relays to a running Asc Desktop. */
export const DESKTOP_HOST = "com.asc.desktop";
/** Port opened by the content script for one question. Closing it cancels the answer. */
export const DESKTOP_PORT = "asc.desktop.ask";

export const PROVIDERS = ["asc", "codex", "claude"] as const;
/** "asc" is the hosted service. The others run on the user's computer through Asc Desktop. */
export type Provider = (typeof PROVIDERS)[number];
export type DesktopProvider = Exclude<Provider, "asc">;

export interface Preferences {
  desktop: boolean;
  provider: Provider;
}
export const DEFAULT_PREFERENCES: Preferences = {
  desktop: false,
  provider: "asc",
};

export function isProvider(value: unknown): value is Provider {
  return PROVIDERS.includes(value as Provider);
}

export function parsePreferences(value: unknown): Preferences | undefined {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ["desktop", "provider"]) ||
    typeof value.desktop !== "boolean" ||
    !isProvider(value.provider) ||
    (!value.desktop && value.provider !== "asc")
  )
    return;
  return { desktop: value.desktop, provider: value.provider };
}

export function parsePreferencesChange(
  value: unknown,
): Partial<Preferences> | undefined {
  if (!isRecord(value) || !hasOnlyKeys(value, ["desktop", "provider"])) return;
  if (value.desktop !== undefined && typeof value.desktop !== "boolean") return;
  if (value.provider !== undefined && !isProvider(value.provider)) return;
  return value as Partial<Preferences>;
}

export interface DesktopStatus {
  running: boolean;
  version?: string;
  /** Accelerator registered system-wide by the desktop app. */
  shortcut?: string;
}

export function parseDesktopStatus(value: unknown): DesktopStatus | undefined {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ["running", "version", "shortcut"]) ||
    typeof value.running !== "boolean" ||
    [value.version, value.shortcut].some(
      (text) =>
        text !== undefined && (typeof text !== "string" || text.length > 80),
    )
  )
    return;
  return value as unknown as DesktopStatus;
}

export interface DesktopQuestion {
  conversationId: string;
  provider: DesktopProvider;
  text: string;
  image?: string;
}

export function parseDesktopQuestion(
  value: unknown,
): DesktopQuestion | undefined {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ["conversationId", "provider", "text", "image"]) ||
    !isRequestId(value.conversationId) ||
    (value.provider !== "codex" && value.provider !== "claude") ||
    typeof value.text !== "string" ||
    !value.text.trim() ||
    value.text.length > 10_000 ||
    (value.image !== undefined &&
      (typeof value.image !== "string" ||
        value.image.length > 14_000_000 ||
        !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(
          value.image,
        )))
  )
    return;
  return value as unknown as DesktopQuestion;
}

export type DesktopEvent =
  | { type: "delta" | "done"; text: string }
  | { type: "error"; message: string };

export function parseDesktopEvent(value: unknown): DesktopEvent | undefined {
  if (!isRecord(value)) return;
  if (
    (value.type === "delta" || value.type === "done") &&
    hasOnlyKeys(value, ["type", "text"]) &&
    typeof value.text === "string" &&
    value.text.length <= 1_000_000
  )
    return { type: value.type, text: value.text };
  if (
    value.type === "error" &&
    hasOnlyKeys(value, ["type", "message"]) &&
    typeof value.message === "string"
  )
    return { type: "error", message: value.message.slice(0, 500) };
}

/** Compares a Tauri accelerator with the text Chrome shows for an extension shortcut. */
export function sameShortcut(
  left: string | undefined,
  right: string | undefined,
  mac: boolean,
): boolean {
  const a = shortcutKeys(left, mac);
  return a !== "" && a === shortcutKeys(right, mac);
}

const MODIFIERS: Record<string, string> = {
  control: "ctrl",
  "⌃": "ctrl",
  "⌥": "alt",
  option: "alt",
  "⇧": "shift",
  "⌘": "meta",
  command: "meta",
  cmd: "meta",
  super: "meta",
};

function shortcutKeys(value: string | undefined, mac: boolean): string {
  if (!value) return "";
  // On macOS Chrome shows "⌥⇧V" without separators.
  return value
    .replace(/[⌃⌥⇧⌘]/g, "$&+")
    .split("+")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
    .map((part) => {
      if (["commandorcontrol", "cmdorctrl"].includes(part))
        return mac ? "meta" : "ctrl";
      return MODIFIERS[part] ?? part.replace(/^(key|digit)(?=.$)/, "");
    })
    .sort()
    .join("+");
}
