import { pieces, t } from "../../../../desktop/ui/i18n.js";
import { button, node, openPage } from "./dom";

export type ExtensionState =
  | "checking"
  | "installed"
  | "missing"
  /** The browser cannot have the extension. */
  | "unsupported";

const store = () =>
  document.querySelector<HTMLMetaElement>("meta[name=asc-extension-store]")?.content ?? "";

export const getExtension = (label?: string) =>
  store()
    ? button(label ?? t("Get it in the Chrome Web Store"), "primary", () => openPage(store()))
    : button(label ?? t("Download the extension"), "primary", () => openPage("/download/extension"));

/** Chrome opens its extensions page only from the address bar, so there is no link to it. */
export const installSteps = (): HTMLElement[] =>
  store()
    ? []
    : [
        node(
          "ol",
          "install muted",
          node("li", "", t("Download the file and unzip it into a folder that you will keep.")),
          node("li", "", ...pieces("Open {address} and turn on Developer mode.", { address: node("code", "", "chrome://extensions") })),
          node("li", "", t("Click Load unpacked and select the folder. Then reload this page.")),
        ),
      ];
