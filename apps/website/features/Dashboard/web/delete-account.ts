import { t, told } from "../../../../desktop/ui/i18n.js";
import { button, node } from "./dom";

function show(dialog: HTMLDialogElement, title: HTMLElement) {
  dialog.setAttribute("aria-labelledby", title.id);
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}

/** The server deletes an account only soon after a sign-in. */
export function askToSignInAgain(signIn: () => unknown) {
  const title = node("h2", "", t("Sign in again first"));
  title.id = "delete-account-title";
  const dialog: HTMLDialogElement = node(
    "dialog",
    "",
    node(
      "div",
      "rename-form",
      title,
      node(
        "p",
        "muted",
        t("To delete your account, confirm that it is you by signing in once more. You will come back to this page and have 10 minutes to delete it."),
      ),
      node(
        "div",
        "actions",
        button(t("Cancel"), "secondary", () => dialog.close()),
        button(t("Sign in again"), "primary", () => {
          dialog.close();
          return signIn();
        }),
      ),
    ),
  );
  show(dialog, title);
}

/** Asks for the email of the account, because a deleted account cannot be restored. */
export function askToDeleteAccount(
  email: string,
  remove: (typed: string) => Promise<unknown>,
) {
  const title = node("h2", "", t("Delete account?"));
  title.id = "delete-account-title";
  const note = node(
    "p",
    "muted",
    t("Your Asc account and everything saved in it will be deleted, and all your devices will be signed out. Threads and screenshots on your computers stay there. You cannot undo this."),
  );
  const label = node("label", "muted small", t("Type {email} to confirm.", { email }));
  label.htmlFor = "delete-account-email";
  const field = node("input");
  field.id = label.htmlFor;
  field.type = "email";
  field.autocomplete = "off";
  field.autofocus = true;
  const problem = node("p", "muted small");
  problem.setAttribute("role", "alert");
  problem.hidden = true;

  const cancel = button(t("Cancel"), "secondary", () => dialog.close());
  const confirm = node("button", "button danger", t("Delete account"));
  confirm.type = "submit";
  confirm.disabled = true;
  const matches = () => field.value.trim().toLowerCase() === email.toLowerCase();
  field.oninput = () => (confirm.disabled = !matches());

  const form = node(
    "form",
    "rename-form",
    title,
    note,
    label,
    field,
    problem,
    node("div", "actions", cancel, confirm),
  );
  form.noValidate = true;
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (!matches() || confirm.disabled) return;
    confirm.disabled = true;
    problem.hidden = true;
    try {
      await remove(field.value.trim());
    } catch (error) {
      problem.textContent = told(error instanceof Error ? error.message : error);
      problem.hidden = false;
      confirm.disabled = false;
    }
  };
  const dialog: HTMLDialogElement = node("dialog", "", form);
  show(dialog, title);
}
