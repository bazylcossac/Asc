import { spawn } from "node:child_process";
import { parseArgs } from "node:util";
import { LOCAL_PORT, isPort, localLink, parseWebOrigin } from "@asc/contracts";
import { version } from "../package.json";
import { startInBackground, stopRunning, type Started } from "./background.ts";
import { createChat } from "./chat.ts";
import { findProgram } from "./programs.ts";
import { serve } from "./server.ts";
import { dataDir, openStore, readToken } from "./store.ts";

const HELP = `Connects the Asc dashboard in your browser to Codex and Claude Code on this computer.

Copy the command from the dashboard. It ends with the address of the website.
  --port <number>  Use another port than ${LOCAL_PORT}
  --no-open        Only print the link
  --foreground     Stay in this window instead of the background
`;

function openBrowser(link: string) {
  const [program, ...args] =
    process.platform === "darwin"
      ? ["open", link]
      : process.platform === "win32"
        ? ["rundll32", "url.dll,FileProtocolHandler", link]
        : ["xdg-open", link];
  // The link is printed too, so a system without a browser only needs that.
  spawn(program!, args, { stdio: "ignore", detached: true })
    .on("error", () => {})
    .unref();
}

async function main() {
  const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
  if (major < 20 || (major === 20 && minor < 3))
    throw new Error(
      `Asc needs Node.js 20.3 or newer, and this is ${process.versions.node}. Get the current version from https://nodejs.org/en/download, then run the command again in a new terminal.`,
    );
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      port: { type: "string" },
      "no-open": { type: "boolean" },
      foreground: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help || positionals.length !== 1) return console.log(HELP);
  const origin = parseWebOrigin(positionals[0]!, true);
  const port = values.port === undefined ? LOCAL_PORT : Number(values.port);
  if (!isPort(port)) throw new Error("Choose a port from 1024 to 65535.");

  const root = dataDir();
  const token = await readToken(root);
  // The program in the background answers to the terminal that started it.
  const terminal = process.send?.bind(process);
  if (!terminal) await stopRunning(port, token);
  const started = values.foreground
    ? await run(root, { origin, port, token })
    : await startInBackground(root);
  if (terminal) return void terminal(started);
  if ("error" in started) throw new Error(started.error);

  const opens = !values["no-open"];
  const link = localLink(origin, { port, token });
  const { programs } = started;
  console.log(`
${
  programs.length
    ? `Asc is ready. It uses ${programs.join(" and ")} on this computer.`
    : "Asc is running, but it found neither Claude Code nor Codex. Install one of them and sign in, then select Check again in Settings → Models and limits."
}
${opens ? "\nYour browser opens now, and you can chat there." : ""}
${
  values.foreground
    ? "Keep this window open while you chat. Close it to disconnect."
    : "You can close this window. Asc runs in the background until you restart the computer, or disconnect it in Settings → Account and data."
}

${opens ? "Nothing opened? Open" : "Open"} this link in Chrome, Edge or Firefox. Do not share it, because it gives access to Asc on this computer.

  ${link}
`);
  if (opens) openBrowser(link);
}

/** Serves the dashboard from this process until it is stopped. */
async function run(
  root: string,
  address: { origin: string; port: number; token: string },
): Promise<Started> {
  const stop = () => {
    chat?.stop();
    // A running CLI gets a moment to stop, and its thread is saved as unanswered. The port stays
    // taken until then, so the next copy does not read the threads too early.
    setTimeout(() => process.exit(0), 300);
  };
  let chat: ReturnType<typeof createChat> | undefined;
  const server = await serve({ ...address, version, stop }).catch((error) => {
    if (error?.code !== "EADDRINUSE") throw error;
  });
  if (!server) {
    process.exitCode = 1;
    return {
      error: `Another program uses port ${address.port}. Run the line again with --port ${address.port + 1} at the end.`,
    };
  }
  chat = createChat(await openStore(root), version, server.emit);
  server.use(chat);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(signal, stop);

  const names = { claude: "Claude Code", codex: "Codex" } as const;
  const found = await Promise.all([findProgram("claude"), findProgram("codex")]);
  return { programs: [names.claude, names.codex].filter((_, index) => found[index]) };
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  if (process.send) process.send({ error: message } satisfies Started);
  else console.error(message);
  process.exitCode = 1;
});
