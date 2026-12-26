import { t } from "../../../../desktop/ui/i18n.js";
import { button, node } from "./dom";

/** A click meant for the page before must not land on the answer. */
const READ_MS = 1000;
let open = false;

/** Asks before a link connects this browser to a program. Closing the question means no. */
export function askToConnect(replaces: boolean): Promise<boolean> {
  // One question at a time, so links that keep coming cannot wear the user down.
  if (open) return Promise.resolve(false);
  open = true;
  return new Promise((resolve) => {
    const title = node(
      "h2",
      "",
      replaces ? t("Replace the connection to your computer?") : t("Connect this browser to your computer?"),
    );
    title.id = "connect-title";
    const cancel = button(t("Cancel"), "secondary", () => dialog.close());
    cancel.autofocus = true;
    const connect = button(replaces ? t("Replace") : t("Connect"), "primary", () => dialog.close("yes"));
    connect.disabled = true;
    setTimeout(() => (connect.disabled = false), READ_MS);
    const text = node(
      "p",
      "muted",
      t("Continue only if you have just run the line from Asc in the terminal on this computer. If you got this link from someone or from a website, cancel. The program behind it would see your questions and images."),
    );
    text.id = "connect-text";
    const dialog: HTMLDialogElement = node(
      "dialog",
      "",
      node("div", "rename-form", title, text, node("div", "actions", cancel, connect)),
    );
    dialog.setAttribute("aria-labelledby", title.id);
    dialog.setAttribute("aria-describedby", text.id);
    dialog.onclose = () => {
      open = false;
      dialog.remove();
      resolve(dialog.returnValue === "yes");
    };
    document.body.append(dialog);
    dialog.showModal();
  });
}
