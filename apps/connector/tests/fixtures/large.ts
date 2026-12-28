import { greetLocal, randomProof } from "@asc/contracts";
import { WebSocket } from "ws";
import type { Chat } from "../../src/chat.ts";
import { serve } from "../../src/server.ts";

/** Runs in Node.js, as the connector does. Bun has a `ws` of its own. */
const origin = "https://asc.example";
const token = randomProof();
const server = await serve({ origin, port: 0, token, version: "1.0.0", stop: () => {} });
let length = 0;
server.use({
  run: async (_command: string, args: { text: string }) => {
    length = args.text.length;
  },
} as unknown as Chat);
const large = "x".repeat(1_000_000);
const open = () => new WebSocket(`ws://127.0.0.1:${server.port}`, { origin });

const stranger = open();
let heard = false;
stranger.on("open", () => stranger.send(JSON.stringify({ nonce: randomProof(), large })));
stranger.on("message", () => (heard = true));
stranger.on("error", () => {});
await new Promise((resolve) => stranger.on("close", resolve));

const page = open();
const { hello, answer } = greetLocal({ port: server.port, token });
const next = () => new Promise<string>((resolve) => page.once("message", (data) => resolve(String(data))));
await new Promise((resolve) => page.on("open", resolve));
page.send(JSON.stringify(hello));
page.send(JSON.stringify(await answer(JSON.parse(await next()))));
await next();
page.send(JSON.stringify({ id: 1, command: "search_threads", args: { text: large } }));
await next();
console.log(JSON.stringify({ heard, length }));
server.close();
