import type { AccountSession } from "@asc/auth/management";
import type { AccountSettings } from "@asc/contracts";
import type { BridgeState } from "./bridge";
import { button, node } from "./dom";
import { getExtension, installSteps } from "./extension";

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
  if (kind === "website") return "Website";
  return label.startsWith("Asc Desktop") ? "Desktop app" : "Extension";
}

/** "Chrome on macOS" says more than the whole user agent. */
function browserName(label: string) {
  if (!label.startsWith("Mozilla/")) return label;
  const name = [["Edg/", "Edge"], ["Firefox/", "Firefox"], ["Chrome/", "Chrome"], ["Safari/", "Safari"]]
    .find(([mark]) => label.includes(mark))?.[1] ?? "Browser";
  const system = [["iPhone", "iPhone"], ["iPad", "iPad"], ["Android", "Android"], ["Windows", "Windows"], ["Mac", "macOS"], ["Linux", "Linux"]]
    .find(([mark]) => label.includes(mark))?.[1];
  return system ? `${name} on ${system}` : name;
}

interface WebsiteSession {
  user: { name: string; email: string };
}
const websiteSession = () =>
  request<WebsiteSession | null>("/api/auth/get-session");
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
export function setupAccount(openExtension: () => Promise<unknown>) {
  const panel = document.querySelector<HTMLElement>("#account")!;
  const note = node("p", "muted small");
  note.setAttribute("role", "status");
  const user = node("div", "card", row("Signed in", "Checking your account…"));
  const sessions = node("div", "card", row("Sessions", "Checking active sessions…"));

  /** Runs one action and shows its error under the cards. */
  async function attempt(action: () => Promise<unknown>) {
    note.textContent = "";
    const buttons = [...panel.querySelectorAll("button")];
    for (const item of buttons) item.disabled = true;
    try {
      await action();
    } catch (error) {
      note.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      for (const item of buttons) item.disabled = false;
    }
  }

  const signOut = async () => {
    await request("/api/auth/sign-out", send("POST", {}));
    location.replace("/login");
  };

  async function showUser() {
    const found = await websiteSession();
    if (!found) return location.replace("/login");
    user.replaceChildren(
      row(found.user.name, found.user.email, button("Sign out", "secondary", () => attempt(signOut))),
    );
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
        browserName(session.label) + (session.current ? " · this browser" : ""),
        `${kindName(session)} · last active ${new Date(session.lastSeenAt).toLocaleString()}`,
        button("Disconnect", "secondary", () =>
          attempt(() => revoke({ kind: session.kind, id: session.id }, session.current)),
        ),
      ),
    );
    if (list.some((session) => !session.current))
      rows.push(
        row(
          "Everything else",
          "This website stays signed in here.",
          button("Disconnect all others", "secondary", () =>
            attempt(() => revoke({ others: true })),
          ),
        ),
      );
    sessions.replaceChildren(...rows);
  }

  const extension = node("div", "card");
  /** The connection card covers only the chat, so the settings tell about a missing extension too. */
  function showExtension(state: BridgeState) {
    // Each return to the page tries to connect. The row waits for the result.
    if (state === "connecting" && extension.childElementCount) return;
    if (state === "no-extension")
      return extension.replaceChildren(
        row("Asc extension", "Not in this browser yet. It answers questions about any web page.", getExtension()),
        ...installSteps(),
      );
    if (state === "unsupported")
      return extension.replaceChildren(
        row("Asc extension", "It works in Chrome and Edge. Open this page there to add it."),
      );
    extension.replaceChildren(
      row(
        "Asc extension",
        "Its account, shortcuts and the connection to Asc Desktop.",
        button("Open settings", "secondary", () =>
          attempt(() =>
            openExtension().catch(() => {
              throw new Error("The extension did not respond. Reload it, then try again.");
            }),
          ),
        ),
      ),
    );
  }
  panel.replaceChildren(
    user,
    extension,
    node("h3", "muted small", "Sessions and devices"),
    sessions,
    node("p", "muted small", "Default models, theme, favorite models and question suggestions are saved in this account. Asc Desktop uses them too."),
    note,
  );
  return {
    load: () => attempt(() => Promise.all([showUser(), showSessions()])),
    showExtension,
  };
}
