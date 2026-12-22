import {
  DESKTOP_PORT,
  RPC_ERRORS,
  parseDesktopEvent,
  type DesktopQuestion,
} from "@asc/contracts";

/** Streams one answer from Asc Desktop. Aborting cancels it on the computer too. */
export function askDesktop(
  question: DesktopQuestion,
  onText: (text: string) => void,
  signal: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const port = chrome.runtime.connect({ name: DESKTOP_PORT });
    let text = "";
    const abort = () => {
      port.disconnect(); // Our own disconnect does not fire onDisconnect here.
      reject(signal.reason);
    };
    const settle = (done: () => void) => {
      signal.removeEventListener("abort", abort);
      done();
    };
    signal.addEventListener("abort", abort, { once: true });
    port.onMessage.addListener((message: unknown) => {
      const event = parseDesktopEvent(message);
      if (event?.type === "delta") onText((text += event.text));
      if (event?.type === "done") settle(() => resolve(event.text));
      if (event?.type === "error")
        settle(() => reject(new Error(event.message)));
    });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      settle(() => reject(new Error(RPC_ERRORS.DESKTOP_UNAVAILABLE)));
    });
    port.postMessage(question);
  });
}
