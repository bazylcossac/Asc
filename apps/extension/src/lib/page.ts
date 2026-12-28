import {
  FRAME_PORT,
  type Box,
  type FrameCommand,
  type ToFrame,
  type ToPage,
} from "./frame";

/** The visited page, as the frame of Asc sees it. */
let port: chrome.runtime.Port | undefined;
let scrollbar = 0;
let commands: FrameCommand[] = [];
let handler: ((command: FrameCommand) => void) | undefined;
const answers = new Map<ToFrame["type"], ((message: ToFrame) => void)[]>();

const send = (message: ToPage) => port?.postMessage(message);

/** Every question to the page gets its answer in order. */
function request<T extends ToFrame["type"]>(message: ToPage, type: T) {
  return new Promise<Extract<ToFrame, { type: T }>>((resolve) => {
    answers.set(type, [
      ...(answers.get(type) ?? []),
      (answer) => resolve(answer as Extract<ToFrame, { type: T }>),
    ]);
    send(message);
  });
}

function runCommands() {
  while (handler && commands.length) handler(commands.shift()!);
}

/**
 * Any page can put this frame on itself. Only the script of Asc on that page knows the secret,
 * so `ready` never runs in a frame that the page made.
 */
export async function connectPage(
  secret: string,
  ready: () => void,
  closed: () => void,
) {
  const tab = await chrome.tabs.getCurrent();
  if (tab?.id === undefined) return;
  const next = chrome.tabs.connect(tab.id, { name: FRAME_PORT, frameId: 0 });
  next.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    if (port) closed();
    port = undefined;
  });
  next.onMessage.addListener((message: ToFrame) => {
    if (message.type !== "command")
      return answers.get(message.type)?.shift()?.(message);
    scrollbar = message.scrollbar;
    commands.push(message.command);
    if (port) return runCommands();
    port = next;
    ready();
  });
  next.postMessage({ type: "hello", secret } satisfies ToPage);
}

export const page = {
  show: (boxes: Box[] | "all") => send({ type: "show", boxes }),
  hide: () => request({ type: "hide" }, "hidden"),
  idle: () => send({ type: "idle" }),
  focus: () => send({ type: "focus" }),
  address: async () => (await request({ type: "address" }, "address")).url,
  /** The part of the page next to its scrollbar. */
  view: () => ({
    width: window.innerWidth - scrollbar,
    height: window.innerHeight,
  }),
  onCommand(run: (command: FrameCommand) => void) {
    handler = run;
    runCommands();
    return () => {
      if (handler === run) handler = undefined;
    };
  },
  /** For a new start with another account. */
  forgetCommands: () => {
    commands = [];
  },
};
