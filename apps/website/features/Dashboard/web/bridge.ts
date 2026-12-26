import {
  MAX_DASHBOARD_CALL,
  RPC_ERRORS,
  parseDashboardFrame,
  type DashboardCommand,
  type RpcErrorCode,
} from "@asc/contracts";

export interface PagePort {
  postMessage: (message: unknown) => void;
  disconnect: () => void;
  onMessage: { addListener: (listener: (message: unknown) => void) => void };
  onDisconnect: { addListener: (listener: () => void) => void };
}

export type BridgeState =
  | "connecting"
  | "connected"
  /** The browser cannot have the extension. */
  | "unsupported"
  | "no-extension"
  | "old-extension"
  /** Asc Desktop is installed and does not run. */
  | "closed"
  | "old-desktop"
  | RpcErrorCode;

/** Why the page could not open a port. */
export class BridgeFailure extends Error {
  readonly state: BridgeState;
  constructor(state: BridgeState) {
    super(state);
    this.state = state;
  }
}

interface Waiting {
  command: DashboardCommand;
  args?: Record<string, unknown>;
  resolve: (value: unknown) => void;
  reject: (reason: string) => void;
}

/** These only read, so they can wait for a connection. The page is complete once they end. */
const PATIENT: DashboardCommand[] = ["snapshot", "provider_status"];
const RETRY_MS = 1000;

/** Sends calls to Asc Desktop or the connector over one port and survives their restart. */
export function createBridge(dependencies: {
  open: () => Promise<PagePort>;
  changed: (state: BridgeState) => void;
  emit: (event: string, payload: unknown) => void;
}) {
  let state: BridgeState = "connecting";
  let port: PagePort | undefined;
  let attempt = 0;
  let wasConnected = false;
  let next = 1;
  let queue: Waiting[] = [];
  const calls = new Map<number, Waiting>();
  const parts = new Map<number, string>();

  function change(value: BridgeState) {
    state = value;
    dependencies.changed(value);
  }

  function send(call: Waiting) {
    const id = next++;
    calls.set(id, call);
    port!.postMessage({
      id,
      command: call.command,
      ...(call.args ? { args: call.args } : {}),
    });
  }

  function lose(reason: BridgeState) {
    const dropped = state === "connected";
    attempt++;
    port = undefined;
    parts.clear();
    const open = [...calls.values()];
    calls.clear();
    for (const call of open) {
      if (PATIENT.includes(call.command)) queue.push(call);
      else call.reject("The connection to your computer was lost.");
    }
    change(reason);
    // An update restarts the app or the extension in a moment.
    if (dropped && reason !== "DASHBOARD_OFF") setTimeout(() => void connect(), RETRY_MS);
  }

  function receive(message: unknown) {
    const frame = parseDashboardFrame(message);
    if (!frame) return;
    // A newer extension may know a reason that this page does not.
    if (frame.type === "refused")
      return lose(
        Object.hasOwn(RPC_ERRORS, frame.code)
          ? (frame.code as RpcErrorCode)
          : "SERVICE_UNAVAILABLE",
      );
    if (frame.type === "closed") return lose("closed");
    if (frame.type === "error") return lose("old-desktop");
    if (frame.type === "ready") {
      change("connected");
      const waiting = queue;
      queue = [];
      waiting.forEach(send);
      if (wasConnected) dependencies.emit("asc:conversations-changed", null);
      wasConnected = true;
      return;
    }
    const text = (parts.get(frame.id) ?? "") + frame.text;
    if (!frame.last) return void parts.set(frame.id, text);
    parts.delete(frame.id);
    const value = JSON.parse(text);
    if (!frame.id) return dependencies.emit(value.event, value.payload);
    const call = calls.get(frame.id);
    calls.delete(frame.id);
    if (value.ok) call?.resolve(value.result);
    else call?.reject(value.error);
  }

  /** `launch` starts Asc Desktop when it is closed, so only a click may ask for it. */
  async function connect(launch = false) {
    if (port || (state === "connecting" && attempt)) return;
    const turn = ++attempt;
    change("connecting");
    let opened: PagePort;
    try {
      opened = await dependencies.open();
    } catch (error) {
      if (turn !== attempt) return;
      return change(
        error instanceof BridgeFailure ? error.state : "SERVICE_UNAVAILABLE",
      );
    }
    if (turn !== attempt) return opened.disconnect();
    port = opened;
    opened.onMessage.addListener((message) => {
      if (port === opened) receive(message);
    });
    // An extension that knows the dashboard always gives a reason first.
    opened.onDisconnect.addListener(() => {
      if (port === opened)
        lose(state === "connected" ? "DESKTOP_UNAVAILABLE" : "old-extension");
    });
    opened.postMessage({ launch });
  }

  function invoke(
    command: DashboardCommand,
    args?: Record<string, unknown>,
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (
        ["send_message", "suggest_questions"].includes(command) &&
        JSON.stringify(args).length > MAX_DASHBOARD_CALL
      )
        return reject(
          "These images are too large to send from the browser. Remove some of them.",
        );
      const call = { command, args, resolve, reject };
      if (state === "connected") return send(call);
      if (PATIENT.includes(command)) return void queue.push(call);
      reject("Codex and Claude Code are not connected.");
    });
  }

  return { connect, invoke, state: () => state };
}
