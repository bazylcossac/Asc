import { t, told } from "./i18n.js";
import { overlay } from "./overlay.js";
import { openSignIn } from "./welcome.js";

const { core } = window.__TAURI__;
const find = (selector) => document.querySelector(selector);
const line = find("#asc-account-status");
const result = find("#asc-account-result");
const signIn = find("#asc-sign-in");
const signOut = find("#asc-sign-out");
const signOutDialog = find("#sign-out-dialog");
const signedIn = find("#signed-in");
const deleteRow = find("#asc-delete-row");
const deleteDialog = find("#remove-account-dialog");
const deleteWord = find("#remove-account-word");
const deleteError = find("#remove-account-error");
const deleteButton = find("#remove-account");
/** Typed to confirm, the same in every language. */
const WORD = "DELETE";
let revision = 0;

/** The account at the bottom of the sidebar. The last known one shows before the server answers. */
function showSignedIn(email) {
  signedIn.title = email ? t("Signed in as {email}", { email }) : t("Account");
  signedIn.setAttribute("aria-label", email ? `${t("Account")}, ${signedIn.title}` : signedIn.title);
  const avatar = signedIn.querySelector(".avatar");
  avatar.hidden = !email;
  avatar.textContent = email?.[0] || "";
}

function render({ state, email }) {
  line.textContent = {
    checking: t("Checking your account…"),
    unconfigured: t("This build is not connected to an Asc server, so signing in is not available."),
    signedOut: t("Use the same account as on the website."),
    connected: t("Signed in as {email}", { email }),
    offline: t("Signed in as {email}. Asc is not reachable right now.", { email }),
    unknown: t("Could not check your account."),
  }[state];
  const known = ["connected", "offline"].includes(state);
  signIn.hidden = !["signedOut", "unknown"].includes(state);
  signOut.hidden = deleteRow.hidden = !known;
  if (["checking", "unknown"].includes(state)) return;
  if (known) localStorage.setItem("accountEmail", email);
  else localStorage.removeItem("accountEmail");
  showSignedIn(known ? email : null);
}

export async function refreshAccount() {
  const current = ++revision;
  let account;
  try {
    account = await core.invoke("asc_account");
  } catch (error) {
    account = { state: "unknown" };
    result.textContent = told(error);
  }
  // A slow check must not replace the result of a later sign-in.
  if (current === revision) render(account);
}
document.addEventListener("account-changed", refreshAccount);

signIn.onclick = () => {
  result.textContent = "";
  void openSignIn();
};
find("#stay-signed-in").onclick = () => signOutDialog.close();
signOut.onclick = () => {
  // The dashboard asks with the same dialog, so the answer is set for each question.
  find("#sign-out-anyway").onclick = () => {
    signOutDialog.close();
    void leaveAccount();
  };
  signOutDialog.showModal();
};
async function leaveAccount() {
  signOut.disabled = true;
  result.textContent = "";
  try {
    await core.invoke("asc_sign_out");
  } catch (error) {
    result.textContent = told(error);
  }
  signOut.disabled = false;
  await refreshAccount();
}

find("#asc-delete").onclick = () => {
  find("#remove-account-label").textContent = t("Type {word} to confirm.", { word: WORD });
  deleteWord.value = "";
  deleteButton.disabled = true;
  deleteError.hidden = true;
  deleteDialog.showModal();
};
find("#keep-account").onclick = () => deleteDialog.close();
deleteWord.oninput = () => { deleteButton.disabled = deleteWord.value.trim() !== WORD; };
deleteDialog.querySelector("form").onsubmit = async (event) => {
  event.preventDefault();
  if (deleteButton.disabled) return;
  deleteButton.disabled = true;
  deleteError.hidden = true;
  result.textContent = "";
  try {
    await core.invoke("asc_delete_account");
    deleteDialog.close();
    result.textContent = t("Your account is deleted.");
  } catch (error) {
    deleteError.textContent = told(error);
    deleteError.hidden = false;
    deleteButton.disabled = deleteWord.value.trim() !== WORD;
  }
  await refreshAccount();
};
signedIn.onclick = () => document.dispatchEvent(new CustomEvent("open-settings", { detail: "account" }));
render({ state: "checking" });
// The overlay loads this page too, but only the desktop window shows the account.
if (!overlay) {
  showSignedIn(localStorage.getItem("accountEmail"));
  void refreshAccount();
}
