import { timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { isProof, isRecord, localProof, parseDashboardCall, randomProof } from "@asc/contracts";
import { WebSocketServer, type RawData, type WebSocket } from "ws";
import type { Chat } from "./chat.ts";

/** A message can carry several images as data URLs. The page has a lower limit. */
const MAX_CALL = 48 * 1024 * 1024;
/** What a program can send before it proves that it knows the token. The page needs far less. */
const MAX_HELLO = 16 * 1024;
const HELLO_MS = 10_000;
/** Close code for a message that breaks the rules, such as a wrong proof. */
export const REFUSED = 1008;

function parse(data: RawData): unknown {
  try {
    return JSON.parse(data.toString());
  } catch {
    return;
  }
}

function sameProof(given: unknown, expected: string): boolean {
  if (typeof given !== "string") return false;
  const [a, b] = [Buffer.from(given), Buffer.from(expected)];
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Serves the dashboard of one website. Any page can open a socket to this computer, so a
 * browser must come from that website, and it must know the token from the link of the terminal.
 * Both sides prove that they know it and neither sends it, so a program in the place of the
 * connector learns nothing.
 * Browsers always name the website. A program that names none can only stop the connector.
 */
export async function serve(options: {
  origin: string;
  port: number;
  token: string;
  version: string;
  stop: () => void;
}) {
  const { origin, token, version, stop } = options;
  const pages = new Set<WebSocket>();
  let chat: Chat | undefined;
  const server = new WebSocketServer({
    host: "127.0.0.1",
    port: options.port,
    maxPayload: MAX_CALL,
    verifyClient: (info: { origin?: string }) => !info.origin || info.origin === origin,
  });
  await once(server, "listening");
  const { port } = server.address() as { port: number };

  /** The frames of Asc Desktop, so the page has one way to read both. Zero marks an event. */
  const part = (id: number, value: unknown) =>
    JSON.stringify({ type: "part", id, text: JSON.stringify(value), last: true });

  async function answer(page: WebSocket, data: RawData) {
    const message = parse(data);
    if (isRecord(message) && message.stop === true) return stop();
    const call = parseDashboardCall(message);
    if (!call || !chat) return page.close(REFUSED);
    const reply = await chat.run(call.command, call.args).then(
      (result) => ({ ok: true, result }),
      (error) => ({ ok: false, error: error instanceof Error ? error.message : String(error) }),
    );
    // A closed page drops the reply. The thread keeps it.
    page.send(part(call.id, reply), () => {});
  }

  server.on("connection", (page, { headers, socket }) => {
    // The limit of the server is for pictures, and ws would first collect such a message whole.
    const guard = () => {
      if (socket.bytesRead > MAX_HELLO) page.terminate();
    };
    socket.on("data", guard);
    page.on("error", () => page.terminate());
    const timer = setTimeout(() => page.close(REFUSED), HELLO_MS);
    page.once("message", async (data) => {
      const hello = parse(data);
      if (!isRecord(hello) || !isProof(hello.nonce)) return page.close(REFUSED);
      const nonces: [string, string] = [hello.nonce, randomProof()];
      const proof = await localProof("connector", { port, token }, nonces);
      const expected = await localProof("caller", { port, token }, nonces);
      page.once("message", (data) => {
        clearTimeout(timer);
        const answered = parse(data);
        if (!isRecord(answered) || !sameProof(answered.proof, expected)) return page.close(REFUSED);
        if (answered.stop === true) return stop();
        if (!headers.origin) return page.close(REFUSED);
        socket.off("data", guard);
        pages.add(page);
        page.on("message", (data) => void answer(page, data));
        page.send(JSON.stringify({ type: "ready", version }));
      });
      page.send(JSON.stringify({ nonce: nonces[1], proof }), () => {});
    });
    page.on("close", () => {
      clearTimeout(timer);
      pages.delete(page);
    });
  });

  return {
    port,
    /** The threads load only after the port is free, so two copies never write one file. */
    use: (value: Chat) => void (chat = value),
    emit(event: string, payload: unknown) {
      const frame = part(0, { event, payload });
      for (const page of pages) page.send(frame, () => {});
    },
    close() {
      for (const page of server.clients) page.terminate();
      server.close();
    },
  };
}
