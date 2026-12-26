import { spawn } from "node:child_process";
import { greetLocal } from "@asc/contracts";
import { WebSocket } from "ws";

const START_MS = 30_000;
const STOP_MS = 3000;

/** What the program in the background tells the terminal that started it. */
export type Started = { programs: string[] } | { error: string };

/**
 * Starts this program again without a window. It outlives the terminal, which only waits until
 * the port answers. `node -e` keeps its code in `execArgv`, so the same line runs once more.
 */
export function startInBackground(folder: string): Promise<Started> {
  const child = spawn(
    process.execPath,
    [...process.execArgv, ...process.argv.slice(1), "--foreground"],
    {
      cwd: folder,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    },
  );
  return new Promise((resolve) => {
    const finish = (result: Started) => {
      clearTimeout(timer);
      child.removeAllListeners();
      if (child.connected) child.disconnect();
      if ("error" in result) child.kill();
      child.unref();
      resolve(result);
    };
    const fail = () => finish({ error: "Asc could not start in the background. Try again, or add --foreground to keep it in this window." });
    const timer = setTimeout(fail, START_MS);
    child.once("message", (message) => finish(message as Started));
    child.once("error", fail);
    child.once("exit", fail);
  });
}

/** Ends the copy that already runs, so the line always leaves the newest one behind. */
export function stopRunning(port: number, token: string): Promise<void> {
  return new Promise((resolve) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}`, { handshakeTimeout: STOP_MS });
    const timer = setTimeout(() => socket.terminate(), STOP_MS);
    const { hello, answer } = greetLocal({ port, token });
    socket.on("open", () => socket.send(JSON.stringify(hello)));
    socket.once("message", async (data) => {
      const proof = await Promise.resolve(data.toString()).then(JSON.parse).then(answer).catch(() => undefined);
      if (proof) socket.send(JSON.stringify({ ...proof, stop: true }), () => {});
      else socket.terminate();
    });
    // Nothing listens there, or it is another program. Then the port tells.
    socket.on("error", () => {});
    socket.on("close", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}
