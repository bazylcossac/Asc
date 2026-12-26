import { pieces, t } from "../../../../desktop/ui/i18n.js";
import { button, node, openPage } from "./dom";
import { localCommand } from "./local";

const CLAUDE = "https://code.claude.com/docs/en/terminal-guide";
const CODEX = "https://learn.chatgpt.com/docs/codex/cli";
const STEP = "setup-step";
const STEPS = 3;

export interface Computer {
  /** What /download/node calls the system. */
  system: "mac" | "windows" | "linux";
  terminal: string;
  /** How to open the terminal. The values are keys and words to type. */
  open: string;
  openKeys: Record<string, string>;
  paste: string[];
  enter: string;
  /** The official installers, as in Asc Desktop. */
  claude: string;
  codex: string;
  /** Linux has a different command for each distribution, and the page of Node.js lists them. */
  install?: string;
}

const UNIX = {
  claude: "curl -fsSL https://claude.ai/install.sh | bash",
  codex: "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
};

export function computer(agent: string): Computer {
  if (agent.includes("Windows"))
    return {
      system: "windows",
      terminal: "PowerShell",
      open: "Press the {windows} key, type {terminal} and press {enter}.",
      openKeys: { windows: "Windows", terminal: "PowerShell", enter: "Enter" },
      paste: ["Ctrl", "V"],
      enter: "Enter",
      claude: "irm https://claude.ai/install.ps1 | iex",
      codex: "irm https://chatgpt.com/codex/install.ps1 | iex",
      install: "winget install OpenJS.NodeJS.LTS",
    };
  if (agent.includes("Macintosh"))
    return {
      system: "mac",
      terminal: "Terminal",
      open: "Press {command} {space}, type {terminal} and press {enter}.",
      openKeys: { command: "⌘", space: "Space", terminal: "Terminal", enter: "Return" },
      paste: ["⌘", "V"],
      enter: "Return",
      ...UNIX,
      install: "brew install node",
    };
  return {
    system: "linux",
    terminal: "Terminal",
    open: "Find {terminal} among your apps and open it.",
    openKeys: { terminal: "Terminal" },
    paste: ["Ctrl", "Shift", "V"],
    enter: "Enter",
    ...UNIX,
  };
}

const key = (name: string) => node("kbd", "", t(name));
const withKeys = (text: string, keys: Record<string, string>) =>
  pieces(text, Object.fromEntries(Object.entries(keys).map(([name, value]) => [name, key(value)])));

function copyButton(label: string, style: "primary" | "secondary", text: string) {
  const copy = button(label, style, async () => {
    await navigator.clipboard.writeText(text);
    copy.textContent = t("Copied");
    setTimeout(() => (copy.textContent = label), 2500);
  });
  return copy;
}

const more = (title: string, ...parts: (Node | string)[]) =>
  node("details", "small", node("summary", "", title), ...parts);

function app(name: string, text: string, install: string, link: string) {
  const copy = copyButton(t("Copy to terminal"), "secondary", install);
  copy.title = install;
  copy.setAttribute("aria-description", t("The command that installs {name}", { name }));
  const docs = button(t("Docs"), "secondary", () => openPage(link));
  docs.setAttribute("aria-label", `${t("Docs")}: ${name}`);
  return node(
    "div",
    "setup-app",
    node("div", "", node("strong", "", name), node("p", "muted small", text)),
    copy,
    docs,
  );
}

const savedStep = () => {
  const step = Number(localStorage.getItem(STEP));
  return step >= 1 && step <= STEPS ? step : 1;
};

/** Leads to the first chat one small step at a time. Someone who has chatted before sees only the last. */
export function setupGuide(paired: boolean): HTMLElement {
  const { system, terminal, open, openKeys, paste, enter, claude, codex, install } = computer(navigator.userAgent);
  const command = localCommand(location.origin);
  const guide = node("div", "setup");
  /** A sentence about pasting. The shortcut is a few keys next to each other. */
  const withPaste = (text: string) =>
    pieces(text, {
      keys: paste.flatMap((name, at) => (at ? [" ", key(name)] : [key(name)])),
      enter: key(enter),
    });

  function show(step: number, again = false, moved = true) {
    if (!again) localStorage.setItem(STEP, String(step));
    const go = (label: string, style: "primary" | "secondary", to: number) =>
      button(label, style, () => show(to));
    const steps: Record<number, () => (Node | string)[]> = {
      1: () => [
        node("h2", "", t("Bring your AI to this page")),
        node("p", "muted", t("Asc chats through Claude Code or Codex on your computer. You need one of them. Not signed in to it yet? You can do that later in Settings → Models and limits.")),
        app("Claude Code", t("For a paid Claude plan"), claude, CLAUDE),
        app("Codex", t("For a ChatGPT account"), codex, CODEX),
        node(
          "p",
          "setup-keys muted small",
          t("To install one, copy its command."),
          " ",
          ...withKeys(open, openKeys),
          " ",
          ...withPaste("Then paste it with {keys} and press {enter}."),
        ),
        node("div", "actions", go(t("I have one of them"), "primary", 2)),
        node(
          "p",
          "muted small",
          ...pieces("Want an easier way? {link}, a regular app that helps you install them.", {
            link: node("a", "", t("Get Asc Desktop")),
          }),
        ),
      ],
      2: () => [
        node("h2", "", t("Install Node.js")),
        node("p", "muted", t("A small free program that lets this page talk to Claude Code or Codex. You install it only once.")),
        node(
          "ol",
          "",
          node("li", "", button(t("Download Node.js"), "primary", () => openPage(`/download/node?system=${system}`))),
          node(
            "li",
            "",
            system === "linux"
              ? t("Follow the steps for your system on the page that opens.")
              : system === "mac"
                ? t("Open the downloaded file and click Continue until it finishes.")
                : t("Open the downloaded file and click Next until it finishes."),
          ),
          node("li", "", t("Come back here and continue.")),
        ),
        ...(install
          ? [
              more(
                t("I prefer to install it with a command"),
                node("div", "setup-code", node("code", "", install), copyButton(t("Copy"), "secondary", install)),
              ),
            ]
          : []),
        node(
          "div",
          "actions",
          go(t("Back"), "secondary", 1),
          go(t("Node.js is installed"), "secondary", 3),
        ),
      ],
      3: () => [
        node("h2", "", again ? t("Connect your computer again") : t("Connect this page")),
        node(
          "p",
          "muted",
          again
            ? t("Asc stops when the computer restarts. Your chats are saved, so just start it the same way as before.")
            : t("You will paste one line into {terminal}, an app that is already on your computer. It starts a small Asc program that connects this page to Claude Code or Codex.", { terminal: t(terminal) }),
        ),
        node(
          "ol",
          "",
          node("li", "", copyButton(t("Copy the line"), "primary", command)),
          node("li", "", ...withKeys(open, openKeys)),
          node("li", "", ...withPaste("Paste the line with {keys} and press {enter}. Asc opens again, ready to chat.")),
        ),
        node("p", "muted small", t("Then you can close {terminal}. Asc runs in the background until you restart the computer or disconnect it in Settings → Account and data. If your browser asks for access to apps on this device, allow it.", { terminal: t(terminal) })),
        more(
          t("It did not work"),
          node(
            "ul",
            "",
            node("li", "", ...pieces("{terminal} says that “node” is not found or not recognized, or that Asc needs a newer Node.js: {install}, then close {terminal} and open it again.", {
              terminal: t(terminal),
              install: go(t("install Node.js"), "secondary", 2),
            })),
            node("li", "", t("{terminal} says that Asc is ready, but nothing opened: open the link that it shows in Chrome, Edge or Firefox.", { terminal: t(terminal) })),
          ),
        ),
        more(
          t("See the line and what it does"),
          node("p", "muted", t("It downloads the Asc program from this website and starts it. The program passes your messages to Claude Code or Codex on your computer, and runs without a window until you restart the computer or disconnect it.")),
          node("div", "setup-code", node("code", "", command)),
        ),
        node("div", "actions", again ? go(t("Set up from the start"), "secondary", 1) : go(t("Back"), "secondary", 2)),
      ],
    };
    guide.replaceChildren(
      ...(again ? [] : [node("p", "setup-progress muted small", t("Step {step} of {steps}", { step, steps: STEPS }))]),
      ...steps[step]!(),
    );
    const link = guide.querySelector("a");
    if (link) Object.assign(link, { href: "/", target: "_blank", rel: "noopener noreferrer" });
    if (!moved) return;
    // The button that was clicked is gone, so the keyboard goes on from the new title.
    const title = guide.querySelector("h2")!;
    title.tabIndex = -1;
    title.focus();
  }

  show(paired ? STEPS : savedStep(), paired, false);
  return guide;
}
