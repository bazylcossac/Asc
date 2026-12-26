import { RPC_ERRORS } from "@asc/contracts";
import { t } from "../../../../desktop/ui/i18n.js";
import type { BridgeState } from "./bridge";
import { button, node, openPage } from "./dom";
import { getExtension, installSteps } from "./extension";
import { savedLink } from "./local";
import { setupGuide } from "./setup";

const RELEASES = "https://github.com/bazylcossac/Asc/releases";

export interface ConnectActions {
  connect: (launch?: boolean) => void;
  openExtension: () => void;
  /** This browser has used the connector, so its user knows the way. */
  paired: boolean;
}

type Card = [title: string, text: string, ...parts: HTMLElement[]];

/** Safari does not let a website reach a program on the same computer. */
const isSafari = () =>
  location.protocol === "https:" &&
  /^((?!chrome|chromium|android|crios|fxios).)*safari/i.test(navigator.userAgent);

/** The shortest way to a chat. It needs neither the extension nor Asc Desktop. */
function localCard(paired: boolean, ...others: HTMLElement[]): Card {
  if (!isSafari()) return ["", "", setupGuide(paired), ...others];
  const link = savedLink();
  if (!link)
    return [
      t("Open Asc in Chrome, Edge or Firefox"),
      t("Safari does not let a website reach Claude Code and Codex on your computer. Your account and settings work here too."),
    ];
  // The terminal opens the default browser, which on a Mac is often this one.
  const copy = button(t("Copy the link"), "primary", async () => {
    await navigator.clipboard.writeText(link);
    copy.textContent = t("Copied");
  });
  return [
    t("Almost there. Chat in Chrome, Edge or Firefox"),
    t("Your computer is ready, but Safari does not let a website reach it. Copy this link and open it in one of those browsers. Do not share it."),
    copy,
  ];
}

function describe(state: BridgeState, { connect, openExtension, paired }: ConnectActions): Card {
  const again = (label = t("Try again")) => button(label, "secondary", () => connect());
  switch (state) {
    case "connected":
    case "connecting":
      return [
        t("Connecting to your computer…"),
        paired ? t("If your browser asks, let Asc access apps on this device.") : "",
      ];
    case "unsupported":
    case "no-extension":
      return localCard(paired, ...(paired ? [again(t("Connect now"))] : []));
    case "old-extension":
      return [
        t("Update the Asc extension"),
        t("This version cannot connect to the dashboard yet."),
        ...installSteps(),
        getExtension(),
        again(),
      ];
    case "DASHBOARD_OFF":
      return localCard(
        paired,
        node("p", "muted small", t("Do you have Asc Desktop? Turn on “Send questions to Asc Desktop” and “Use Asc Desktop in the dashboard” in the extension instead.")),
        button(t("Open extension settings"), "secondary", openExtension),
        again(),
      );
    case "DESKTOP_NOT_INSTALLED":
      return localCard(
        paired,
        button(t("Get Asc Desktop instead"), "secondary", () => openPage(RELEASES)),
        again(),
      );
    case "old-desktop":
      return [
        t("Update Asc Desktop"),
        t("This version cannot connect to the dashboard yet."),
        button(t("Download"), "primary", () => openPage(RELEASES)),
        again(),
      ];
    case "closed":
    case "DESKTOP_UNAVAILABLE":
      return [
        t("Asc Desktop is closed"),
        t("Your threads are saved there. It opens in the background, without a window."),
        button(t("Open Asc Desktop"), "primary", () => connect(true)),
      ];
    case "DESKTOP_PENDING":
      return [t("Chrome is finishing the setup"), t("This takes about half a minute.")];
    default:
      return [t("Could not connect to Asc Desktop"), t(RPC_ERRORS[state]), again()];
  }
}

let shown = "";
/** Covers the chat until Asc Desktop or the connector answers. */
export function showConnection(state: BridgeState, actions: ConnectActions) {
  const card = document.querySelector<HTMLElement>("#bridge");
  if (!card) return;
  const connected = state === "connected";
  card.hidden = connected;
  for (const part of document.querySelectorAll<HTMLElement>("#messages, .compose-area, #capture"))
    part.inert = !connected;
  // Drawing the same card again would lose a click that also brings the window back.
  const key = `${state} ${actions.paired}`;
  if (key === shown) return;
  shown = key;
  if (connected) return card.replaceChildren();
  const [title, text, ...parts] = describe(state, actions);
  const buttons = parts.filter((part) => part instanceof HTMLButtonElement);
  card.dataset.state = state;
  card.replaceChildren(
    ...(title ? [node("h2", "", title)] : []),
    ...(text ? [node("p", "muted", text)] : []),
    ...parts.filter((part) => !(part instanceof HTMLButtonElement)),
    ...(buttons.length ? [node("div", "actions", ...buttons)] : []),
  );
}
