import { RPC_ERRORS } from "@asc/contracts";
import type { BridgeState } from "./bridge";
import { button, node, openPage } from "./dom";
import { getExtension, installSteps } from "./extension";

const RELEASES = "https://github.com/bazylcossac/Asc/releases";

/** Many people use only the extension, so the app is never a condition. */
const WITHOUT_APP =
  "The extension works on its own: press Alt+V on a web page and select an area.";

export interface ConnectActions {
  connect: (launch?: boolean) => void;
  openExtension: () => void;
}

type Card = [title: string, text: string, ...parts: HTMLElement[]];

function describe(state: BridgeState, { connect, openExtension }: ConnectActions): Card {
  const again = () => button("Try again", "secondary", () => connect());
  switch (state) {
    case "connected":
    case "connecting":
      return ["Connecting to Asc Desktop…", ""];
    case "unsupported":
      return [
        "Open the dashboard in Chrome or Edge",
        "The chat reaches Codex and Claude Code on your computer through the Asc extension, which this browser does not support. Your account and settings work here too.",
      ];
    case "no-extension":
      return [
        "Add the Asc extension",
        "This browser does not have it yet. It answers questions about any web page. With Asc Desktop it also brings Codex and Claude Code to this page.",
        ...installSteps(),
        getExtension(),
        // Chrome shows a new extension only to pages that load after it.
        button("I’ve added it", "secondary", () => location.reload()),
      ];
    case "old-extension":
      return [
        "Update the Asc extension",
        "This version cannot connect the dashboard yet.",
        ...installSteps(),
        getExtension(),
        again(),
      ];
    case "DASHBOARD_OFF":
      return [
        "Ask on any page, or connect Asc Desktop",
        `${WITHOUT_APP} To chat here with Codex and Claude Code, install Asc Desktop. Then turn on “Send questions to Asc Desktop” and “Use Asc Desktop in the dashboard” in the extension’s settings.`,
        button("Open extension settings", "primary", openExtension),
        button("Get Asc Desktop", "secondary", () => openPage(RELEASES)),
        again(),
      ];
    case "DESKTOP_NOT_INSTALLED":
      return [
        "Asc Desktop is not installed",
        `${WITHOUT_APP} To chat here with Codex and Claude Code, install Asc Desktop and open it once.`,
        button("Download", "primary", () => openPage(RELEASES)),
        again(),
      ];
    case "old-desktop":
      return [
        "Update Asc Desktop",
        "This version cannot connect to the dashboard yet.",
        button("Download", "primary", () => openPage(RELEASES)),
        again(),
      ];
    case "closed":
    case "DESKTOP_UNAVAILABLE":
      return [
        "Asc Desktop is closed",
        "Your threads are saved there. It opens in the background, without a window.",
        button("Open Asc Desktop", "primary", () => connect(true)),
      ];
    case "DESKTOP_PENDING":
      return ["Chrome is finishing the setup", "This takes about half a minute."];
    default:
      return ["Could not connect to Asc Desktop", RPC_ERRORS[state], again()];
  }
}

/** Covers the chat until Asc Desktop answers. */
export function showConnection(state: BridgeState, actions: ConnectActions) {
  const card = document.querySelector<HTMLElement>("#bridge");
  if (!card) return;
  const connected = state === "connected";
  card.hidden = connected;
  for (const part of document.querySelectorAll<HTMLElement>("#messages, .compose-area, #capture"))
    part.inert = !connected;
  if (connected) return card.replaceChildren();
  const [title, text, ...parts] = describe(state, actions);
  const buttons = parts.filter((part) => part instanceof HTMLButtonElement);
  card.dataset.state = state;
  card.replaceChildren(
    node("h2", "", title),
    ...(text ? [node("p", "muted", text)] : []),
    ...parts.filter((part) => !(part instanceof HTMLButtonElement)),
    ...(buttons.length ? [node("div", "actions", ...buttons)] : []),
  );
}
