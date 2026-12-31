import { t } from "../../../../desktop/ui/i18n.js";
import { button, openPage } from "./dom";

export type ExtensionState =
  | "checking"
  | "installed"
  | "missing"
  /** The browser cannot have the extension. */
  | "unsupported";

const store = () =>
  document.querySelector<HTMLMetaElement>("meta[name=asc-extension-store]")?.content ?? "";

/** Until the extension is in the Chrome Web Store, the page does not mention it to people without it. */
export const isOffered = () => store() !== "";

export const getExtension = (label?: string) =>
  button(label ?? t("Get it in the Chrome Web Store"), "primary", () => openPage(store()));
