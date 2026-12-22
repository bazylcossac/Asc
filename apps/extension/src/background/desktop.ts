import {
  PROTOCOL_VERSION,
  RPC_ERRORS,
  parseDesktopEvent,
  parseDesktopQuestion,
  parseDesktopStatus,
  type DesktopEvent,
  type DesktopStatus,
  type RpcErrorCode,
} from "@asc/contracts";
import { OperationError } from "./router";

/** The part of chrome.runtime.Port shared by content script and native ports. */
export interface MessagePort {
  postMessage: (message: unknown) => void;
  disconnect: () => void;
  onMessage: { addListener: (listener: (message: unknown) => void) => void };
  onDisconnect: { addListener: (listener: () => void) => void };
}

export function createDesktop(dependencies: {
  enabled: () => Promise<boolean>;
  /** Missing in a worker that started before the user granted the permission. */
  connect: () => (() => MessagePort) | undefined;
  /** chrome.runtime.lastError, which is only readable inside onDisconnect. */
  lastError: () => string | undefined;
  statusTimeoutMs?: number;
}) {
  const failure = (): RpcErrorCode =>
    /not found|forbidden/i.test(dependencies.lastError() ?? "")
      ? "DESKTOP_NOT_INSTALLED"
      : "DESKTOP_UNAVAILABLE";

  /** Asks the host for its state. This never launches the desktop app. */
  async function status(): Promise<DesktopStatus> {
    if (!(await dependencies.enabled()))
      throw new OperationError("DESKTOP_UNAVAILABLE");
    const connect = dependencies.connect();
    if (!connect) throw new OperationError("DESKTOP_PENDING");
    return new Promise((resolve, reject) => {
      const native = connect();
      const finish = (error?: RpcErrorCode, result?: DesktopStatus) => {
        clearTimeout(timer);
        native.disconnect();
        if (result) resolve(result);
        else reject(new OperationError(error ?? "DESKTOP_UNAVAILABLE"));
      };
      const timer = setTimeout(finish, dependencies.statusTimeoutMs ?? 5000);
      native.onMessage.addListener((message) =>
        finish(undefined, parseDesktopStatus(message)),
      );
      native.onDisconnect.addListener(() => finish(failure()));
      native.postMessage({ protocolVersion: PROTOCOL_VERSION, type: "status" });
    });
  }

  /** Relays one question. Either side closing its port ends the other. */
  function answer(page: MessagePort) {
    let native: MessagePort | undefined;
    let started = false;
    let closed = false;
    const finish = (event?: DesktopEvent) => {
      if (closed) return;
      closed = true;
      if (event) page.postMessage(event);
      native?.disconnect();
      page.disconnect();
    };
    const fail = (code: RpcErrorCode) =>
      finish({ type: "error", message: RPC_ERRORS[code] });

    page.onDisconnect.addListener(() => {
      if (closed) return;
      closed = true;
      native?.disconnect();
    });
    page.onMessage.addListener((message) => {
      if (started) return;
      started = true;
      const question = parseDesktopQuestion(message);
      if (!question) return fail("INVALID_REQUEST");
      void dependencies
        .enabled()
        .then((enabled) => {
          if (closed) return;
          if (!enabled) return fail("FORBIDDEN");
          const connect = dependencies.connect();
          if (!connect) return fail("DESKTOP_PENDING");
          native = connect();
          native.onMessage.addListener((reply) => {
            if (closed) return;
            const event = parseDesktopEvent(reply);
            if (!event) return fail("DESKTOP_UNAVAILABLE");
            if (event.type === "delta") page.postMessage(event);
            else finish(event);
          });
          native.onDisconnect.addListener(() => fail(failure()));
          native.postMessage({
            protocolVersion: PROTOCOL_VERSION,
            type: "ask",
            question,
          });
        })
        .catch(() => fail("DESKTOP_UNAVAILABLE"));
    });
  }
  return { status, answer };
}
