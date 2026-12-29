import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { isRecord } from "@asc/contracts";
import "@desktop/vendor/katex-fonts.css";
import mathStyles from "@desktop/vendor/katex.css?inline";
import desktopStyles from "@desktop/style.css?inline";
import themes from "@desktop/themes.css?inline";
import App from "./App";
import { connectPage, page } from "./lib/page";
import styles from "./window.css?inline";

function run() {
  const style = document.createElement("style");
  // The page of the app is the element with this class. The document itself keeps the light
  // color scheme of the frame around it, because it would not be transparent with another one.
  style.textContent =
    (mathStyles + desktopStyles + themes).replaceAll(":root", ".asc-root") + styles;
  document.head.append(style);
  const root = createRoot(document.getElementById("root")!);
  let accountVersion = 0;
  const render = () => root.render(createElement(App, { key: accountVersion }));
  render();

  chrome.runtime.onMessage.addListener((message: unknown, sender) => {
    if (
      sender.id === chrome.runtime.id &&
      isRecord(message) &&
      message.protocolVersion === 1 &&
      message.type === "asc.account.changed" &&
      Object.keys(message).length === 2
    ) {
      accountVersion++;
      page.forgetCommands();
      render(); // Clear questions, screenshots and attachments when credentials change.
    }
  });
  return () => root.unmount();
}

if (window.parent !== window) {
  let stop: (() => void) | undefined;
  const greet = (event: MessageEvent) => {
    if (event.source !== window.parent || !isRecord(event.data)) return;
    const { asc } = event.data;
    if (typeof asc !== "string") return;
    window.removeEventListener("message", greet);
    void connectPage(
      asc,
      () => {
        stop = run();
      },
      () => stop?.(),
    );
  };
  window.addEventListener("message", greet);
}
