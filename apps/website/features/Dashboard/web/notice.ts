import { t } from "../../../../desktop/ui/i18n.js";
import { button, node } from "./dom";
import { getExtension, isOffered, type ExtensionState } from "./extension";

let dismissed = false;

/** Warns about a missing extension above the chat. A closed warning comes back with the next visit. */
export function showExtensionNotice(state: ExtensionState) {
  const notice = document.querySelector<HTMLElement>("#extension-notice");
  if (!notice) return;
  notice.hidden = dismissed || state !== "missing" || !isOffered();
  if (notice.hidden || notice.childElementCount) return;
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
    getExtension(t("Get the extension")),
    close,
  );
}
