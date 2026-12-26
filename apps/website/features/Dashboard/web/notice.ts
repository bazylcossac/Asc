import { t } from "../../../../desktop/ui/i18n.js";
import { button, node } from "./dom";
import { getExtension, installSteps, type ExtensionState } from "./extension";

let dismissed = false;

/** Warns about a missing extension above the chat. A closed warning comes back with the next visit. */
export function showExtensionNotice(state: ExtensionState, openAccount: () => void) {
  const notice = document.querySelector<HTMLElement>("#extension-notice");
  if (!notice) return;
  notice.hidden = dismissed || state !== "missing";
  if (notice.hidden || notice.childElementCount) return;
  const get = getExtension(t("Get the extension"));
  // Without the store, the steps in the settings tell what to do with the file.
  if (installSteps().length) get.addEventListener("click", openAccount);
  const close = button("×", "secondary", () => {
    dismissed = true;
    notice.hidden = true;
  });
  close.className = "icon-button";
  close.title = t("Dismiss");
  close.setAttribute("aria-label", t("Dismiss"));
  notice.append(
    node(
      "p",
      "",
      node("strong", "", t("The Asc extension is not installed.")),
      " " + t("You can chat without it, but Asc works best with it. Add it and sign in."),
    ),
    get,
    close,
  );
}
