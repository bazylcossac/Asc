import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import type { Provider } from "./types.ts";

const windows = process.platform === "win32";

/** The same places as in Asc Desktop. A terminal can have a shorter PATH than the installers use. */
function pathDirs(): string[] {
  const { PATH = "", APPDATA, LOCALAPPDATA } = process.env;
  const home = homedir();
  const extra = windows
    ? [
        join(home, ".local/bin"),
        APPDATA && join(APPDATA, "npm"),
        LOCALAPPDATA && join(LOCALAPPDATA, "Programs/OpenAI/Codex/bin"),
        LOCALAPPDATA && join(LOCALAPPDATA, "Microsoft/WindowsApps"),
      ]
    : [
        "/opt/homebrew/bin",
        "/usr/local/bin",
        "/usr/bin",
        join(home, ".local/bin"),
        join(home, ".bun/bin"),
      ];
  const all = [...PATH.split(delimiter), ...extra];
  return [...new Set(all.filter((path): path is string => !!path && isAbsolute(path)))];
}

function installed(provider: Provider): string[] {
  const dirs = pathDirs();
  const found = dirs.map((dir) => join(dir, windows ? `${provider}.exe` : provider));
  if (windows && provider === "codex") {
    // npm installs a script there. The program itself is deeper.
    const arm = process.arch === "arm64";
    const vendor = `@openai/codex-win32-${arm ? "arm64" : "x64"}/vendor/${arm ? "aarch64" : "x86_64"}-pc-windows-msvc/bin/codex.exe`;
    for (const dir of dirs)
      found.push(
        join(dir, "node_modules/@openai/codex/node_modules", vendor),
        join(dir, "node_modules", vendor),
      );
  }
  return found.filter((path) => existsSync(path));
}

/** "codex-cli 0.160.0" as numbers that can be compared. */
const version = (program: string) =>
  new Promise<number[]>((resolve) =>
    execFile(program, ["--version"], { windowsHide: true, timeout: 5000 }, (_, output) =>
      resolve((/(\d+)\.(\d+)\.(\d+)/.exec(output ?? "") ?? []).slice(1).map(Number)),
    ),
  );

export function newest<T>(items: { item: T; version: number[] }[]): T | undefined {
  const later = (a: number[], b: number[]) =>
    [0, 1, 2].map((at) => (a[at] ?? 0) - (b[at] ?? 0)).find((step) => step) ?? 0;
  return items.reduce<(typeof items)[number] | undefined>(
    (best, next) => (!best || later(next.version, best.version) > 0 ? next : best),
    undefined,
  )?.item;
}

let chosen: { found: string; program: string } | undefined;

/** An outdated Codex lists models that no longer work, so the newest one wins over PATH order. */
export async function findProgram(provider: Provider): Promise<string | undefined> {
  const found = installed(provider);
  if (provider === "claude" || found.length < 2) return found[0];
  const key = found.join("\n");
  if (chosen?.found !== key) {
    const items = await Promise.all(
      found.map(async (item) => ({ item, version: await version(item) })),
    );
    chosen = { found: key, program: newest(items)! };
  }
  return chosen.program;
}

/** The CLIs use the sign-in of the user, as in Asc Desktop, and not a key from this terminal. */
const HIDDEN = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "OPENAI_API_KEY",
  "CODEX_API_KEY",
  // Set when the command runs inside Claude Code.
  "CLAUDECODE",
];

function environment(extra: Record<string, string> = {}) {
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: pathDirs().join(delimiter), ...extra };
  for (const name of HIDDEN) delete env[name];
  return env;
}

export interface Running {
  /** Sends one JSON message. */
  write(message: unknown): void;
  /** Every JSON message of the program, until it exits. */
  messages: AsyncIterable<Json>;
  /** Closes the input and waits until the program has saved its session. */
  finish(): Promise<void>;
  stop(): void;
}
// The messages of the CLIs have no published types, and each field is checked where it is used.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any;

export interface RunOptions {
  workspace: string;
  signal?: AbortSignal;
  env?: Record<string, string>;
}

/** Starts a CLI that speaks JSON lines. */
export async function start(
  provider: Provider,
  args: string[],
  { workspace, signal, env }: RunOptions,
): Promise<Running> {
  const program = await findProgram(provider);
  if (!program) throw new Error("Install the selected CLI and sign in first.");
  signal?.throwIfAborted();
  const child = spawn(program, args, {
    cwd: workspace,
    env: environment(env),
    stdio: ["pipe", "pipe", "ignore"],
    windowsHide: true,
    signal,
  });
  // The end of the output already tells that the program is gone.
  child.on("error", () => {});
  child.stdin.on("error", () => {});
  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
    child.once("error", () => resolve());
  });
  async function* messages() {
    for await (const line of createInterface({ input: child.stdout })) {
      try {
        yield JSON.parse(line);
      } catch {
        // Anything else is a note for people.
      }
    }
  }
  return {
    write: (message) => void child.stdin.write(JSON.stringify(message) + "\n"),
    messages: messages(),
    finish() {
      child.stdin.end();
      return exited;
    },
    stop: () => void child.kill(),
  };
}

/** Runs a command to its end and returns what it printed, also when it reports a failure. */
export async function output(
  provider: Provider,
  args: string[],
  workspace: string,
  timeout: number,
): Promise<{ ok: boolean; text: string }> {
  const program = await findProgram(provider);
  if (!program) throw new Error("Install the selected CLI and sign in first.");
  return new Promise((resolve) => {
    const child = execFile(
      program,
      args,
      { cwd: workspace, env: environment(), windowsHide: true, timeout },
      (error, text) => resolve({ ok: !error, text }),
    );
    child.stdin?.end();
  });
}
