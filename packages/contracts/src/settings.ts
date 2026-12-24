import { hasOnlyKeys, isRecord } from "./security.ts";

/** The model of new threads and its reasoning effort, or null for the default effort. */
export interface ModelChoice {
  model: string;
  effort: string | null;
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
}

const isName = (value: unknown, length: number): value is string =>
  typeof value === "string" && !!value && value.length <= length;
const isChoice = (value: unknown) =>
  value === null ||
  (isRecord(value) &&
    hasOnlyKeys(value, ["model", "effort"]) &&
    isName(value.model, 120) &&
    (value.effort === null || isName(value.effort, 40)));

const checks: Record<keyof AccountSettings, (value: unknown) => boolean> = {
  "model:codex": isChoice,
  "model:claude": isChoice,
  theme: (value) => isName(value, 40),
  suggestions: (value) => typeof value === "boolean",
  favorites: (value) =>
    Array.isArray(value) &&
    value.length <= 50 &&
    value.every((item) => isName(item, 140)),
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
