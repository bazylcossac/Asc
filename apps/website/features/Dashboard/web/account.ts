import type { AccountSession } from "@asc/auth/management";
import type { AccountSettings } from "@asc/contracts";
import { locale, t, told } from "../../../../desktop/ui/i18n.js";
import { signedInRecently } from "@/utils/account-deletion-check";
import { askToDeleteAccount, askToSignInAgain } from "./delete-account";
import { button, node } from "./dom";
import { getExtension, isOffered, type ExtensionState } from "./extension";

const SESSIONS = "/api/account/sessions";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const body = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(body?.error ?? "Asc is unavailable. Please try again.");
  return body;
}

const send = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

function row(title: string, text: string, ...actions: Node[]) {
  return node(
    "div",
    "setting",
    node("span", "", node("strong", "", title), node("span", "", text)),
    ...actions,
  );
}

function kindName({ kind, label }: AccountSession) {
  if (kind === "website") return t("Website");
  return label.startsWith("Asc Desktop") ? t("Desktop app") : t("Extension");
}

/** "Chrome on macOS" says more than the whole user agent. */
function browserName(label: string) {
  if (!label.startsWith("Mozilla/")) return label;
  const name = [["Edg/", "Edge"], ["Firefox/", "Firefox"], ["Chrome/", "Chrome"], ["Safari/", "Safari"]]
    .find(([mark]) => label.includes(mark))?.[1] ?? t("Browser");
  const system = [["iPhone", "iPhone"], ["iPad", "iPad"], ["Android", "Android"], ["Windows", "Windows"], ["Mac", "macOS"], ["Linux", "Linux"]]
    .find(([mark]) => label.includes(mark))?.[1];
  return system ? t("{browser} on {system}", { browser: name, system }) : name;
}

/** Asks with the dialog of the shared page. Its Cancel button works in desktop/ui/account.js. */
function askToSignOut(signOut: () => unknown) {
  const dialog = document.querySelector<HTMLDialogElement>("#sign-out-dialog")!;
  document.querySelector<HTMLButtonElement>("#sign-out-anyway")!.onclick = () => {
    dialog.close();
    void signOut();
  };
  dialog.showModal();
}

interface WebsiteSession {
  user: { id: string; name: string; email: string };
  session: { createdAt: string };
}
const websiteSession = () =>
  request<WebsiteSession | null>("/api/auth/get-session");
export const accountId = async () => (await websiteSession())?.user.id;
export const accountEmail = async () =>
  (await websiteSession())?.user.email ?? null;

export const accountSettings = async (change?: AccountSettings) =>
  (
    await request<{ settings: AccountSettings }>(
      "/api/account/settings",
      change && send("POST", { settings: change }),
    )
  ).settings;

/** The Asc account. It has no part in the threads, which stay on this computer. */
export function setupAccount(openExtension: () => Promise<unknown>, disconnect: () => void) {
  const panel = document.querySelector<HTMLElement>("#account")!;
  const note = node("p", "muted small");
  note.setAttribute("role", "status");
  const user = node("div", "card", row(t("Signed in"), t("Checking your account…")));
  const sessions = node("div", "card", row(t("Sessions"), t("Checking active sessions…")));

  /** Runs one action and shows its error under the cards. */
  async function attempt(action: () => Promise<unknown>) {
    note.textContent = "";
    const buttons = [...panel.querySelectorAll("button")];
    for (const item of buttons) item.disabled = true;
    try {
      await action();
    } catch (error) {
      note.textContent = told(error instanceof Error ? error.message : error);
    } finally {
      for (const item of buttons) item.disabled = false;
    }
  }

  const signOut = async (next = "/login") => {
    await request("/api/auth/sign-out", send("POST", {}));
    location.replace(next);
  };

  const deletion = node("div", "card");
  deletion.hidden = true;
  const deleteAccount = async (email: string) => {
    await request("/api/account", send("DELETE", { email }));
    location.replace("/login");
  };

  async function showUser() {
    const found = await websiteSession();
    if (!found) return location.replace("/login");
    user.replaceChildren(
      row(found.user.name, found.user.email, button(t("Sign out"), "secondary", () => askToSignOut(() => attempt(() => signOut())))),
    );
    deletion.replaceChildren(
      row(
        t("Delete account"),
        t("Deletes the account and everything saved in it. Threads on your computers stay."),
        button(t("Delete…"), "danger", () =>
          signedInRecently(found.session.createdAt)
            ? askToDeleteAccount(found.user.email, deleteAccount)
            : askToSignInAgain(() =>
                attempt(() => signOut("/login?returnTo=/dashboard/settings")),
              ),
        ),
      ),
    );
    deletion.hidden = false;
  }

  async function revoke(target: unknown, current = false) {
    await request(SESSIONS, send("DELETE", target));
    if (current) return location.replace("/login");
    await showSessions();
  }

  async function showSessions() {
    const { sessions: list } = await request<{ sessions: AccountSession[] }>(SESSIONS);
    const rows = list.map((session) =>
      row(
        browserName(session.label) + (session.current ? ` · ${t("this browser")}` : ""),
        `${kindName(session)} · ${t("last active {time}", { time: new Date(session.lastSeenAt).toLocaleString(locale()) })}`,
        button(t("Disconnect"), "secondary", () => {
          const disconnect = () =>
            attempt(() => revoke({ kind: session.kind, id: session.id }, session.current));
          // Disconnecting this browser signs out of the page.
          return session.current ? askToSignOut(disconnect) : disconnect();
        }),
      ),
    );
    if (list.some((session) => !session.current))
      rows.push(
        row(
          t("Everything else"),
          t("This website stays signed in here."),
          button(t("Disconnect all others"), "secondary", () =>
            attempt(() => revoke({ others: true })),
          ),
        ),
      );
    sessions.replaceChildren(...rows);
  }

  const extension = node("div", "card");
  function showExtension(state: ExtensionState) {
    extension.hidden = state !== "installed" && !isOffered();
    if (state === "missing")
      return extension.replaceChildren(
        row(t("Asc extension"), t("Not in this browser yet. It answers questions about any web page."), getExtension()),
      );
    if (state === "unsupported")
      return extension.replaceChildren(
        row(t("Asc extension"), t("It works in Chrome and Edge. Open this page there to add it.")),
      );
    extension.replaceChildren(
      row(
        t("Asc extension"),
        t("Its account, shortcuts and the connection to Asc Desktop."),
        button(t("Open settings"), "secondary", () =>
          attempt(() =>
            openExtension().catch(() => {
              throw new Error("The extension did not respond. Reload it, then try again.");
            }),
          ),
        ),
      ),
    );
  }
  // The program in the background has no window, so this is where it can be seen and stopped.
  const computer = node(
    "div",
    "card",
    row(
      t("Claude Code and Codex"),
      t("Connected by a small Asc program that runs in the background on this computer. It stops when you disconnect it or restart the computer."),
      button(t("Disconnect"), "secondary", disconnect),
    ),
  );
  computer.hidden = true;
  panel.replaceChildren(
    user,
    computer,
    extension,
    node("h3", "muted small", t("Sessions and devices")),
    sessions,
    node("p", "muted small", t("Default models, theme, favorite models, question suggestions and the places of chats are saved in this account. Asc Desktop uses them too.")),
    deletion,
    note,
  );
  return {
    load: () => attempt(() => Promise.all([showUser(), showSessions()])),
    showExtension,
    showComputer: (connected: boolean) => void (computer.hidden = !connected),
  };
}
