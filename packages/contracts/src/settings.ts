import { hasOnlyKeys, isRecord } from "./security.ts";

/** The model of new threads and its reasoning effort, or null for the default effort. */
export interface ModelChoice {
  model: string;
  effort: string | null;
}

/** A place where a chat opens. */
export interface Place {
  /** 0 is the main screen. The others follow from left to right. */
  screen: number;
  /** The share of the free space on the left of the chat and above it, from 0 to 1. */
  x: number;
  y: number;
}
/** The first chat and up to four more that new screenshots open. */
export const MAX_PLACES = 5;
export interface Places {
  /** The chat opens next to the region. The chosen places are only kept. */
  automatic: boolean;
  spots: Place[];
}

/**
 * Settings that follow the Asc account. What belongs to one computer, such as the capture
 * shortcut, stays there. `src-tauri/src/synced.rs` checks the same list.
 */
export interface AccountSettings {
  /** Null means the last used model. */
  "model:codex"?: ModelChoice | null;
  "model:claude"?: ModelChoice | null;
  theme?: string;
  /** Suggest questions for a new screenshot. */
  suggestions?: boolean;
  /** Models with a star, as `provider:model`. */
  favorites?: string[];
  /** A new screenshot joins the open chat, or it opens another one. */
  nextCapture?: "add" | "window";
  places?: Places;
}

/** The part that the window of the extension on a web page needs. */
export type WindowSettings = Pick<
  AccountSettings,
  "theme" | "nextCapture" | "places"
>;

const isName = (value: unknown, length: number): value is string =>
  typeof value === "string" && !!value && value.length <= length;
const isChoice = (value: unknown) =>
  value === null ||
  (isRecord(value) &&
    hasOnlyKeys(value, ["model", "effort"]) &&
    isName(value.model, 120) &&
    (value.effort === null || isName(value.effort, 40)));

const isShare = (value: unknown) =>
  typeof value === "number" && value >= 0 && value <= 1;
const isPlaces = (value: unknown) =>
  isRecord(value) &&
  hasOnlyKeys(value, ["automatic", "spots"]) &&
  typeof value.automatic === "boolean" &&
  Array.isArray(value.spots) &&
  value.spots.length >= 1 &&
  value.spots.length <= MAX_PLACES &&
  value.spots.every(
    (spot) =>
      isRecord(spot) &&
      hasOnlyKeys(spot, ["screen", "x", "y"]) &&
      Number.isInteger(spot.screen) &&
      (spot.screen as number) >= 0 &&
      (spot.screen as number) < 16 &&
      isShare(spot.x) &&
      isShare(spot.y),
  );

const checks: Record<keyof AccountSettings, (value: unknown) => boolean> = {
  "model:codex": isChoice,
  "model:claude": isChoice,
  theme: (value) => isName(value, 40),
  suggestions: (value) => typeof value === "boolean",
  favorites: (value) =>
    Array.isArray(value) &&
    value.length <= 50 &&
    value.every((item) => isName(item, 140)),
  nextCapture: (value) => value === "add" || value === "window",
  places: isPlaces,
};

/** Accepts any part of the settings, because only the changed ones are sent. */
export function parseAccountSettings(
  value: unknown,
): AccountSettings | undefined {
  if (
    !isRecord(value) ||
    !Object.entries(value).every(
      ([key, item]) =>
        Object.hasOwn(checks, key) &&
        checks[key as keyof AccountSettings](item),
    )
  )
    return;
  return value as AccountSettings;
}

/** Reads what the server keeps. A newer version of Asc can have settings that this one lacks. */
export function knownAccountSettings(value: unknown): AccountSettings {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(([key, item]) =>
      parseAccountSettings({ [key]: item }),
    ),
  );
}
