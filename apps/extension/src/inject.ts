import { createRoot } from "react-dom/client";
import { createElement } from "react";
import styles from "./index.css?inline";
import App from "./App";

(() => {
  const ascWindow = window as Window & { __ASC_OVERLAY__?: boolean };
  if (ascWindow.__ASC_OVERLAY__) return;
  ascWindow.__ASC_OVERLAY__ = true;

  const container = document.createElement("div");
  container.id = "asc-overlay-root";
  document.body.appendChild(container);
  const shadow = container.attachShadow({ mode: "open" });
  const root = document.createElement("div");
  root.className = "dark";
  shadow.appendChild(root);
  // Typing in Asc must not trigger the page's own keyboard shortcuts.
  for (const type of ["keydown", "keypress", "keyup"])
    container.addEventListener(type, (event) => event.stopPropagation());
  const style = document.createElement("style");
  style.textContent = styles;
  shadow.appendChild(style);
  const reactRoot = createRoot(root);
  let accountVersion = 0;
  const render = () =>
    reactRoot.render(createElement(App, { key: accountVersion }));
  render();

  // There is deliberately no window.postMessage bridge on the visited page.
  chrome.runtime.onMessage.addListener((message: unknown, sender) => {
    if (
      sender.id !== chrome.runtime.id ||
      !message ||
      typeof message !== "object"
    )
      return;
    const event = message as Record<string, unknown>;
    if (
      event.protocolVersion === 1 &&
      event.type === "asc.account.changed" &&
      Object.keys(event).length === 2
    ) {
      accountVersion++;
      render(); // Clear questions, screenshots and attachments when credentials change.
    }
  });
})();
