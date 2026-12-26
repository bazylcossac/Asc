import type { DesktopProvider } from "@asc/contracts";

export type Provider = DesktopProvider;

/** Tokens of one reply. `inputTokens` includes cached input. */
export interface Usage {
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  costUsd: number | null;
  contextTokens: number | null;
  contextWindow: number | null;
  durationMs: number | null;
}

export interface Model {
  id: string;
  /** Full model name behind an alias such as `opus`. */
  resolved: string;
  name: string;
  description: string;
  efforts: string[];
  defaultEffort: string | null;
  isDefault: boolean;
  older: boolean;
}

export interface Limit {
  label: string;
  usedPercent: number;
  windowMinutes: number | null;
  /** Unix seconds from Codex, an ISO 8601 string from Claude Code. */
  resetsAt: number | string | null;
}

export interface Status {
  state: "missing" | "signedOut" | "otherAuth" | "unavailable" | "connected";
  plan: string | null;
  email: string | null;
  version: string | null;
  models: Model[];
  /** Null when the provider did not report limits. */
  limits: Limit[] | null;
  exhausted: boolean;
}

export const status = (
  state: Status["state"],
  more: Partial<Status> = {},
): Status => ({
  state,
  plan: null,
  email: null,
  version: null,
  models: [],
  limits: null,
  exhausted: false,
  ...more,
});

export interface Image {
  path: string;
  type: "image/png" | "image/jpeg";
}

export interface Turn {
  prompt: string;
  images: Image[];
  model: string | null;
  effort: string | null;
  /** The session of the CLI that this thread continues. */
  session?: string;
  workspace: string;
  signal: AbortSignal;
  emit: (text: string) => void;
  /** Codex names its session before it answers. */
  opened: (session: string) => void;
}

export interface Reply {
  text: string;
  model: string | null;
  usage: Usage;
}

export const CHAT_INSTRUCTIONS =
  "Answer the question using the user's text and attached images. Do not run commands, access additional files or modify anything. When a command or file you write needs a password, token or key, leave a clear placeholder. Never ask for such a value in chat.";

export const text = (value: unknown) => (typeof value === "string" ? value : "");
export const count = (value: unknown) => (typeof value === "number" ? value : 0);
export const plan = (value: unknown) =>
  typeof value === "string" && value && value !== "unknown" && value.length <= 40 ? value : null;
