import { isRecord } from "@asc/contracts";
import {
  clipPath,
  FRAME_PATH,
  FRAME_PORT,
  isFrameCommand,
  isFrameUrl,
  parseToPage,
  type FrameCommand,
  type ToFrame,
} from "./lib/frame";

/**
 * The only part of Asc in the visited page. It holds a frame with the origin of the extension
 * and never sees a question, a reply or a screenshot.
 */
(() => {
  const ascWindow = window as Window & { __ASC_OVERLAY__?: boolean };
  if (ascWindow.__ASC_OVERLAY__) return;
  ascWindow.__ASC_OVERLAY__ = true;

  let host: HTMLElement | undefined;
  let frame: HTMLIFrameElement | undefined;
  let port: chrome.runtime.Port | undefined;
  /** Proves that a port comes from the frame made here, not from one that the page made. */
  let secret: string | undefined;
  let waiting: FrameCommand | undefined;
  /** What had the focus before Asc took it. */
  let before: Element | null = null;

  const send = (message: ToFrame) => port?.postMessage(message);
  const start = (command: FrameCommand) =>
    send({
      type: "command",
      command,
      scrollbar: Math.max(
        0,
        window.innerWidth - document.documentElement.clientWidth,
      ),
    });
  const show = (visible: boolean) =>
    host?.style.setProperty("visibility", visible ? "visible" : "hidden", "important");

  function create() {
    host?.remove();
    port?.disconnect();
    port = undefined;
    secret = undefined;
    host = document.createElement("div");
    host.id = "asc-overlay-root";
    host.popover = "manual";
    host.style.cssText = Object.entries({
      all: "initial",
      display: "block",
      position: "fixed",
      inset: "0",
      width: "100vw",
      height: "100vh",
      margin: "0",
      overflow: "hidden",
      "z-index": "2147483647",
      "pointer-events": "none",
      visibility: "hidden",
    })
      .map(([name, value]) => `${name}: ${value} !important;`)
      .join("");
    const made = document.createElement("iframe");
    made.title = "Asc";
    // The star, because the address in `src` is not the origin that the frame ends up with.
    made.allow = "clipboard-write *";
    // With another color scheme than its document, a frame is not transparent.
    made.style.cssText =
      "display: block; width: 100%; height: 100%; border: 0; background: transparent; color-scheme: light; pointer-events: auto;";
    made.src = chrome.runtime.getURL(FRAME_PATH);
    made.addEventListener("load", () => {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      secret = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
      // The address in `src` changes with each session, so pages cannot look for Asc with it.
      made.contentWindow?.postMessage(
        { asc: secret },
        `chrome-extension://${chrome.runtime.id}`,
      );
    });
    frame = made;
    host.attachShadow({ mode: "closed" }).append(made);
    document.documentElement.append(host);
  }

  /** The top layer is above everything on the page, also above an open dialog. */
  function raise() {
    if (!host) return;
    if (host.matches(":popover-open")) host.hidePopover();
    host.showPopover();
  }

  function run(command: FrameCommand) {
    if (!host?.isConnected || !port) {
      waiting = command;
      if (!host?.isConnected) create();
      raise();
      return;
    }
    raise();
    start(command);
  }

  const nextFrame = () =>
    new Promise((resolve) => requestAnimationFrame(resolve));

  async function receive(value: unknown) {
    const message = parseToPage(value);
    if (!message || !frame) return;
    switch (message.type) {
      case "show":
        frame.style.clipPath =
          message.boxes === "all" ? "none" : clipPath(message.boxes);
        return show(true);
      case "hide":
        show(false);
        // The first frame hides Asc and the second one shows the page without it.
        await nextFrame();
        await nextFrame();
        return send({ type: "hidden" });
      case "idle":
        show(false);
        if (document.activeElement === host) {
          if (before instanceof HTMLElement && before.isConnected)
            before.focus({ preventScroll: true });
          else host?.blur();
        }
        before = null;
        return;
      case "focus":
        if (document.activeElement !== host) before = document.activeElement;
        return frame.focus({ preventScroll: true });
      case "address":
        return send({ type: "address", url: window.location.href });
    }
  }

  chrome.runtime.onConnect.addListener((next) => {
    if (next.name !== FRAME_PORT) return;
    if (
      next.sender?.id !== chrome.runtime.id ||
      !isFrameUrl(next.sender.url, chrome.runtime.id)
    )
      return next.disconnect();
    next.onMessage.addListener((value: unknown) => {
      if (next === port) return void receive(value);
      const message = parseToPage(value);
      if (message?.type !== "hello" || !secret || message.secret !== secret)
        return next.disconnect();
      secret = undefined;
      port = next;
      if (waiting) start(waiting);
      waiting = undefined;
    });
    next.onDisconnect.addListener(() => {
      if (next !== port) return;
      port = undefined;
      show(false);
    });
  });

  // There is deliberately no window.postMessage bridge on the visited page.
  chrome.runtime.onMessage.addListener((message: unknown, sender) => {
    if (
      sender.id === chrome.runtime.id &&
      isRecord(message) &&
      message.protocolVersion === 1 &&
      message.type === "asc.command" &&
      isFrameCommand(message.command)
    )
      run(message.command);
  });
})();
