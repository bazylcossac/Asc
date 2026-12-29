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
  /** The dashboard on the Asc website may use Asc Desktop. It needs `desktop`. */
  dashboard: boolean;
  provider: Provider;
}
export const DEFAULT_PREFERENCES: Preferences = {
  desktop: false,
  dashboard: false,
  provider: "asc",
};

export function isProvider(value: unknown): value is Provider {
  return PROVIDERS.includes(value as Provider);
}

export function parsePreferences(value: unknown): Preferences | undefined {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ["desktop", "dashboard", "provider"]) ||
    typeof value.desktop !== "boolean" ||
    // Settings saved before the dashboard could connect do not have this one.
    ![true, false, undefined].includes(value.dashboard as boolean) ||
    !isProvider(value.provider) ||
    (!value.desktop && (value.provider !== "asc" || value.dashboard === true))
  )
    return;
  return {
    desktop: value.desktop,
    dashboard: value.dashboard === true,
    provider: value.provider,
  };
}

export function parsePreferencesChange(
  value: unknown,
): Partial<Preferences> | undefined {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ["desktop", "dashboard", "provider"])
  )
    return;
  if (value.desktop !== undefined && typeof value.desktop !== "boolean") return;
  if (value.dashboard !== undefined && typeof value.dashboard !== "boolean")
    return;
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

/** Port the dashboard opens to the extension. It stays open as long as the page. */
export const DASHBOARD_PORT = "asc.dashboard";

/** What the dashboard may ask of Asc Desktop, which checks the same list on its own. */
export const DASHBOARD_COMMANDS = [
  "snapshot",
  "read_thread",
  "search_threads",
  "read_image",
  "edit_thread",
  "mark_read",
  "delete_thread",
  "provider_status",
  "sign_in",
  "send_message",
  "cancel_message",
  "answer_question",
  "suggest_questions",
  "save_settings",
  "merge_settings",
  "begin_capture",
  "take_capture",
  "take_capture_error",
] as const;
export type DashboardCommand = (typeof DASHBOARD_COMMANDS)[number];

/** Asc Desktop closes the connection above 48 MiB. */
export const MAX_DASHBOARD_CALL = 40_000_000;

export interface DashboardCall {
  /** Repeated in the reply. Zero belongs to events. */
  id: number;
  command: DashboardCommand;
  args?: Record<string, unknown>;
}

export function parseDashboardCall(value: unknown): DashboardCall | undefined {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ["id", "command", "args"]) ||
    !Number.isInteger(value.id) ||
    (value.id as number) < 1 ||
    (value.id as number) > 0xffffffff ||
    !DASHBOARD_COMMANDS.includes(value.command as DashboardCommand) ||
    (value.args !== undefined && !isRecord(value.args))
  )
    return;
  return value as unknown as DashboardCall;
}

/** The first message on the port. Only a click may launch the app. */
export function parseDashboardOpening(
  value: unknown,
): { launch: boolean } | undefined {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ["launch"]) ||
    typeof value.launch !== "boolean"
  )
    return;
  return { launch: value.launch };
}

export type DashboardFrame =
  | { type: "ready"; version: string }
  /** A piece of a JSON text. Chrome limits the size of one message. */
  | { type: "part"; id: number; text: string; last: boolean }
  /** The app is installed, but it does not run. */
  | { type: "closed" }
  | { type: "error"; message: string }
  /** The extension did not reach the app. */
  | { type: "refused"; code: string };

/** Reads what Asc Desktop sends for the dashboard, and what the extension passes on. */
export function parseDashboardFrame(value: unknown): DashboardFrame | undefined {
  if (!isRecord(value)) return;
  if (
    value.type === "part" &&
    hasOnlyKeys(value, ["type", "id", "text", "last"]) &&
    Number.isInteger(value.id) &&
    typeof value.text === "string" &&
    typeof value.last === "boolean"
  )
    return value as unknown as DashboardFrame;
  if (
    value.type === "ready" &&
    hasOnlyKeys(value, ["type", "version"]) &&
    typeof value.version === "string" &&
    value.version.length <= 80
  )
    return { type: "ready", version: value.version };
  if (
    (value.type === "closed" && hasOnlyKeys(value, ["type"])) ||
    (value.running === false && hasOnlyKeys(value, ["running"]))
  )
    return { type: "closed" };
  if (
    value.type === "refused" &&
    hasOnlyKeys(value, ["type", "code"]) &&
    typeof value.code === "string"
  )
    return { type: "refused", code: value.code };
  const failure = parseDesktopEvent(value);
  if (failure?.type === "error") return failure;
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
