import { isProof, isRecord, randomProof, sealProof } from "./security.ts";

/** Where the connector in `apps/connector` waits for the dashboard, unless told otherwise. */
export const LOCAL_PORT = 47614;

/** What a browser needs to reach the connector. The token proves that its user allowed it. */
export interface LocalAddress {
  port: number;
  token: string;
}

export const isPort = (value: unknown): value is number =>
  Number.isInteger(value) &&
  (value as number) >= 1024 &&
  (value as number) <= 65535;

/** The part after # never leaves the browser, so the server of the website does not see it. */
export const localLink = (origin: string, { port, token }: LocalAddress) =>
  `${origin}/dashboard#local=${port}.${token}`;

export function parseLocalAddress(value: string): LocalAddress | undefined {
  const [port, token, ...rest] = value.replace(/^#local=/, "").split(".");
  if (rest.length || !isPort(Number(port)) || !isProof(token)) return;
  return { port: Number(port), token };
}

/** The random values of one connection, first the one of the side that connects. */
type Nonces = [caller: string, connector: string];

/**
 * What one side sends to prove that it knows the token. Another program can take the port while
 * the connector does not run, so the token itself is never sent. The port is a part of the proof,
 * because such a program could pass the messages on to a connector on another port.
 */
export const localProof = (
  side: "caller" | "connector",
  { port, token }: LocalAddress,
  nonces: Nonces,
) => sealProof(token, ["asc-local", side, port, ...nonces].join("."));

/** The side that connects. It answers only a connector that has proved itself first. */
export function greetLocal(address: LocalAddress) {
  const nonce = randomProof();
  return {
    hello: { nonce },
    async answer(message: unknown): Promise<{ proof: string } | undefined> {
      if (!isRecord(message) || !isProof(message.nonce)) return;
      const nonces: Nonces = [nonce, message.nonce];
      if (message.proof !== (await localProof("connector", address, nonces))) return;
      return { proof: await localProof("caller", address, nonces) };
    },
  };
}
