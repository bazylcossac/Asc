import {
  PROTOCOL_VERSION,
  RPC_ERRORS,
  parseRpcRequest,
  parseRpcResponse,
  type RpcRequest,
  type RpcResults,
  type RpcType,
  type RpcErrorCode,
} from "./rpc.ts";

export class RpcClientError extends Error {
  readonly code: RpcErrorCode;
  constructor(code: RpcErrorCode) {
    super(RPC_ERRORS[code]);
    this.code = code;
  }
}
export type RpcTransport = (
  request: RpcRequest,
  reply: (response: unknown, error?: string) => void,
) => void;

/** A request has one reply, one deadline and one cancellation/cleanup path. */
export function createRpcClient(transport: RpcTransport) {
  return function request<T extends RpcType>(
    type: T,
    payload?: unknown,
    options: { signal?: AbortSignal; timeoutMs?: number } = {},
  ): Promise<RpcResults[T]> {
    const message = parseRpcRequest({
      protocolVersion: PROTOCOL_VERSION,
      requestId: crypto.randomUUID(),
      type,
      ...(payload === undefined ? {} : { payload }),
    });
    if (!message) return Promise.reject(new RpcClientError("INVALID_REQUEST"));
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (response?: unknown, failure?: RpcErrorCode) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", abort);
        if (failure) return reject(new RpcClientError(failure));
        const parsed = parseRpcResponse(message, response);
        if (!parsed) return reject(new RpcClientError("INVALID_REQUEST"));
        if (!parsed.ok) return reject(new RpcClientError(parsed.error));
        resolve(parsed.result as RpcResults[T]);
      };
      const abort = () => finish(undefined, "TIMEOUT");
      const timer = setTimeout(abort, options.timeoutMs ?? 30_000);
      options.signal?.addEventListener("abort", abort, { once: true });
      if (options.signal?.aborted) return abort();
      try {
        transport(message, (response, error) =>
          finish(response, error ? "SERVICE_UNAVAILABLE" : undefined),
        );
      } catch {
        finish(undefined, "SERVICE_UNAVAILABLE");
      }
    });
  };
}
