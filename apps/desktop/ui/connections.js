const { core } = window.__TAURI__;
const find = (selector) => document.querySelector(selector);
const dialog = find("#account-dialog");
const accounts = document.querySelectorAll(".account");
const status = new Map();
const signingIn = new Set();
const notices = new Map();
const names = { codex: "Codex", claude: "Claude Code" };
const labels = {
  missing: "Install CLI", signedOut: "Sign in", otherAuth: "Other login",
  unavailable: "Unavailable", checking: "Checking…", connected: "Signed in",
};
let selected;

export const providerName = (key) => names[key];
export const canSend = (key) => status.get(key)?.state === "connected";

function label(key) {
  const { state, plan } = status.get(key) || { state: "checking" };
  if (state === "connected" && plan) {
    return plan.replace(/[_-]/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
  }
  return labels[state];
}

export function updateConnection(key) {
  const notice = find("#connection");
  const state = status.get(key)?.state;
  notice.hidden = !state || ["connected", "checking"].includes(state);
  notice.textContent = names[key] + " · " + label(key) + " — Manage connection";
  notice.onclick = () => openAccount(key);
}

function showAccount() {
  const claude = selected === "claude";
  const name = names[selected];
  const account = claude ? "Claude" : "ChatGPT";
  const { state } = status.get(selected) || { state: "checking" };
  const pending = signingIn.has(selected);
  const details = {
    checking: "Checking the local CLI…",
    signedOut: `Sign in with your ${account} account in the browser or run this command in a terminal.`,
    otherAuth: `The CLI uses a different login. Sign in with ${account} to use this connection. This changes your local CLI login.`,
    missing: `Install the official ${name} CLI, run this command in a terminal, then refresh.`,
    unavailable: `Could not check ${name}. Update the CLI, verify your login and refresh.`,
    connected: `Signed in through ${name} with your ${account} account. Your provider determines usage limits and billing.`,
  };
  find("#account-title").textContent = name + " · " + label(selected);
  find("#account-detail").textContent = details[state];
  find("#login-command").textContent = claude ? "claude auth login" : "codex login";
  find("#login-command").hidden = state === "connected" || state === "checking";
  find("#login-result").textContent = pending ? "Finish signing in in your browser." : notices.get(selected) || "";
  find("#login").hidden = !["signedOut", "otherAuth", "unavailable"].includes(state);
  find("#login").disabled = pending;
  find("#check").disabled = state === "checking";
}

function openAccount(key) {
  selected = key;
  showAccount();
  dialog.showModal();
}

function render() {
  for (const button of accounts) {
    const key = button.dataset.provider;
    button.dataset.state = status.get(key)?.state || "checking";
    button.querySelector(".status").textContent = label(key);
    button.title = names[key] + " · " + label(key);
  }
  find("#refresh").disabled = [...status.values()].some(entry => entry.state === "checking");
  if (dialog.open) showAccount();
  document.dispatchEvent(new Event("connections-changed"));
}

async function check(provider) {
  if (status.get(provider)?.state === "checking") return;
  status.set(provider, { state: "checking" });
  render();
  try {
    status.set(provider, await core.invoke("provider_status", { provider }));
  } catch {
    status.set(provider, { state: "unavailable" });
  }
  if (canSend(provider)) notices.delete(provider);
  render();
}

export function refreshConnections() {
  for (const provider of Object.keys(names)) void check(provider);
}

for (const button of accounts) {
  button.addEventListener("click", () => openAccount(button.dataset.provider));
}
find("#refresh").addEventListener("click", refreshConnections);
find("#check").addEventListener("click", () => check(selected));
find("#login").addEventListener("click", async () => {
  const provider = selected;
  signingIn.add(provider);
  notices.delete(provider);
  showAccount();
  try {
    await core.invoke("sign_in", { provider });
  } catch (error) {
    notices.set(provider, String(error));
  } finally {
    signingIn.delete(provider);
    await check(provider);
  }
});
