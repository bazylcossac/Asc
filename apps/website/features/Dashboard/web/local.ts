import {
  greetLocal,
  localLink,
  parseDashboardFrame,
  parseLocalAddress,
  type LocalAddress,
} from "@asc/contracts";
import type { PagePort } from "./bridge";

const KEY = "local";
/** The account that connected this browser. */
const OWNER = "localOwner";
const ANSWER_MS = 5000;
/** Asc Desktop makes pictures smaller on its own. The connector passes them on as they are. */
const MAX_SIDE = 2400;
const MAX_LENGTH = 4_500_000;

/** The SHA-256 of `local.js`. The build puts it here. */
const HASH = process.env.ASC_CONNECTOR_HASH ?? "";

/**
 * Fetches the connector from this website and runs it. It needs nothing but Node.js. The line runs
 * only the file it was made for, also when someone uses it again months later.
 */
export const localCommand = (origin: string, hash = HASH) =>
  `node -e "fetch('${origin}/local.js').then(r=>r.text()).then(t=>require('crypto').createHash('sha256').update(t).digest('hex')=='${hash}'?t:(console.error('Asc has a new version. Reload the page and copy the command again.'),'')).then(eval)" ${origin}`;

const saved = (): LocalAddress | undefined => parseLocalAddress(localStorage.getItem(KEY) ?? "");
/** This browser has opened the link of a connector before. */
export const isPaired = () => !!saved();
/** The link of that connector, for another browser on this computer. */
export function savedLink() {
  const address = saved();
  return address && localLink(location.origin, address);
}

/** Takes the address out of the link that the connector opens. */
export function takeLink(): LocalAddress | undefined {
  if (!location.hash.startsWith("#local=")) return;
  const address = parseLocalAddress(location.hash);
  // The token must not stay in the address bar or the history.
  history.replaceState(null, "", location.pathname + location.search);
  return address;
}

/**
 * Saves the address of a link and tells whether it is a new one. Anyone can send a link, and the
 * program behind it would get every question, so the user has to allow it. Only the connector that
 * this browser already uses knows the saved token, so its links need no answer.
 */
export async function follow(
  address: LocalAddress,
  ask: (replaces: boolean) => Promise<boolean>,
  storage: Storage = localStorage,
): Promise<boolean> {
  const value = `${address.port}.${address.token}`;
  const before = storage.getItem(KEY);
  if (before === value) return false;
  const known = parseLocalAddress(before ?? "")?.token === address.token;
  if (!known) {
    if (!(await ask(!!before))) return false;
    storage.removeItem(OWNER);
  }
  storage.setItem(KEY, value);
  return true;
}

/**
 * The threads on the computer have no account. Someone else who signs in to this browser must
 * not see them, so the connection stays only for the account that made it.
 */
export function keepFor(user: string, storage: Storage = localStorage) {
  if (!storage.getItem(KEY)) return;
  const owner = storage.getItem(OWNER);
  if (!owner) storage.setItem(OWNER, user);
  else if (owner !== user) {
    storage.removeItem(KEY);
    storage.removeItem(OWNER);
  }
}

/** Connects to a running connector. Without one there is nothing to report, so this gives undefined. */
export function openLocal(
  address = saved(),
  connect: (url: string) => WebSocket = (url) => new WebSocket(url),
): Promise<PagePort | undefined> {
  if (!address) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    let receive: (message: unknown) => void = () => {};
    let dropped: () => void = () => {};
    let ready: unknown;
    let timer: ReturnType<typeof setTimeout>;
    const socket = connect(`ws://127.0.0.1:${address.port}`);
    const { hello, answer } = greetLocal(address);
    // The browser may first ask the user, so only the answer has a time limit.
    socket.onopen = () => {
      timer = setTimeout(() => socket.close(), ANSWER_MS);
      socket.send(JSON.stringify(hello));
    };
    // Another program can have the port. It gets nothing before it proves that it is the connector.
    socket.onmessage = async ({ data }) => {
      socket.onmessage = () => socket.close();
      const proof = await Promise.resolve(data).then(JSON.parse).then(answer).catch(() => undefined);
      if (!proof) return socket.close();
      socket.onmessage = listen;
      socket.send(JSON.stringify(proof));
    };
    function listen({ data }: MessageEvent) {
      const message: unknown = JSON.parse(data);
      if (ready) return receive(message);
      if (parseDashboardFrame(message)?.type !== "ready") return socket.close();
      clearTimeout(timer);
      ready = message;
      resolve({
        // The bridge begins with a request to start the app. The connector already runs.
        postMessage: (value) =>
          Object.hasOwn(value as object, "launch")
            ? receive(ready)
            : socket.send(JSON.stringify(value)),
        disconnect: () => socket.close(),
        onMessage: { addListener: (listener) => void (receive = listener) },
        onDisconnect: { addListener: (listener) => void (dropped = listener) },
      });
    }
    socket.onclose = () => {
      clearTimeout(timer);
      if (ready) dropped();
      else resolve(undefined);
    };
  });
}

/** Fits a picture into what the providers accept. */
export async function smaller(source: string): Promise<string> {
  const image = new Image();
  image.src = source;
  await image.decode().catch(() => {
    throw "Asc could not open this image.";
  });
  const { naturalWidth: width, naturalHeight: height } = image;
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  if (scale === 1 && source.length <= MAX_LENGTH) return source;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  const png = canvas.toDataURL("image/png");
  return png.length <= MAX_LENGTH ? png : canvas.toDataURL("image/jpeg", 0.9);
}
