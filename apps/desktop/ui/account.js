import { t, told } from "./i18n.js";
import { overlay } from "./overlay.js";
import { openSignIn } from "./welcome.js";

const { core } = window.__TAURI__;
const find = (selector) => document.querySelector(selector);
const line = find("#asc-account-status");
const result = find("#asc-account-result");
const signIn = find("#asc-sign-in");
const signOut = find("#asc-sign-out");
const signedIn = find("#signed-in");
let revision = 0;

/** The account at the bottom of the sidebar. The last known one shows before the server answers. */
function showSignedIn(email) {
  signedIn.hidden = !email;
  signedIn.title = email ? t("Signed in as {email}", { email }) : "";
  signedIn.setAttribute("aria-label", `${t("Account")}, ${signedIn.title}`);
  signedIn.querySelector(".avatar").textContent = email?.[0] || "";
  signedIn.querySelector(".email").textContent = email || "";
}

function render({ state, email }) {
  line.textContent = {
    checking: t("Checking your account…"),
    unconfigured: t("This build is not connected to an Asc server, so signing in is not available."),
    signedOut: t("Use the same account as on the website and in the browser extension."),
    connected: t("Signed in as {email}", { email }),
    offline: t("Signed in as {email}. Asc is not reachable right now.", { email }),
    unknown: t("Could not check your account."),
  }[state];
  const known = ["connected", "offline"].includes(state);
  signIn.hidden = !["signedOut", "unknown"].includes(state);
  signOut.hidden = !known;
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
signOut.onclick = async () => {
  signOut.disabled = true;
  result.textContent = "";
  try {
    await core.invoke("asc_sign_out");
  } catch (error) {
    result.textContent = told(error);
  }
  signOut.disabled = false;
  await refreshAccount();
};
signedIn.onclick = () => document.dispatchEvent(new CustomEvent("open-settings", { detail: "account" }));
render({ state: "checking" });
// The overlay loads this page too, but only the desktop window shows the account.
if (!overlay) {
  showSignedIn(localStorage.getItem("accountEmail"));
  void refreshAccount();
}
