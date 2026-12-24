import { button, node, openPage } from "./dom";

const store = () =>
  document.querySelector<HTMLMetaElement>("meta[name=asc-extension-store]")?.content ?? "";

export const getExtension = () =>
  store()
    ? button("Get it in the Chrome Web Store", "primary", () => openPage(store()))
    : button("Download the extension", "primary", () => openPage("/download/extension"));

/** Chrome opens its extensions page only from the address bar, so there is no link to it. */
export const installSteps = (): HTMLElement[] =>
  store()
    ? []
    : [
        node(
          "ol",
          "install muted",
          node("li", "", "Download the file and unzip it into a folder that you will keep."),
          node("li", "", "Open ", node("code", "", "chrome://extensions"), " and turn on Developer mode."),
          node("li", "", "Click Load unpacked and select the folder. Then reload this page."),
        ),
      ];
