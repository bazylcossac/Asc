import {
  hashProof,
  randomProof,
  isProof,
  parseDeviceCredentials,
  pairingCallbackCode,
  isRequestId,
  type DeviceCredentials,
  type ConnectionStatus,
} from "@asc/contracts";
import { OperationError } from "./router";

type StoredRefresh = Pick<
  DeviceCredentials,
  "refreshToken" | "sessionId" | "accountLabel" | "refreshExpiresAt"
>;
type StoredAccess = Pick<
  DeviceCredentials,
  "accessToken" | "sessionId" | "accountLabel" | "accessExpiresAt"
>;
export interface AccountStorage {
  readRefresh: () => Promise<StoredRefresh | undefined>;
  readAccess: () => Promise<StoredAccess | undefined>;
  writeCredentials: (credentials: DeviceCredentials) => Promise<void>;
  clearCredentials: () => Promise<void>;
  getDeviceId: () => Promise<string>;
}
export interface AccountDependencies extends AccountStorage {
  webOrigin: string;
  apiOrigin: string;
  redirectUri: string;
  authorize: (url: string) => Promise<string>;
  request: (url: string, init: RequestInit) => Promise<Response>;
  authorizationTimeoutMs?: number;
  deviceLabel?: string;
  accountChanged?: () => Promise<void>;
}

export function createAccountController(dependencies: AccountDependencies) {
  let pendingPairing: Promise<ConnectionStatus> | undefined;
  let pendingRefresh: Promise<StoredAccess> | undefined;
  let disconnecting = false;
  let accountVersion = 0;

  async function authorize(url: string): Promise<string> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        dependencies.authorize(url),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new OperationError("AUTH_TIMEOUT")),
            dependencies.authorizationTimeoutMs ?? 300_000,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function apiRequest(
    path: string,
    body?: unknown,
    accessToken?: string,
  ): Promise<Response> {
    // Native browser fetch rejects a plain dependency object as its receiver.
    // Invoke the transport as a standalone function, never as an object method.
    const request = dependencies.request;
    return request(`${dependencies.apiOrigin}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "Content-Type": "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(25_000),
    });
  }

  async function saveResponse(response: Response): Promise<DeviceCredentials> {
    if (!response.ok) throw new OperationError("NOT_CONNECTED");
    const credentials = parseDeviceCredentials(await response.json());
    if (!credentials) throw new OperationError("PAIRING_FAILED");
    try {
      await dependencies.writeCredentials(credentials);
    } catch {
      await Promise.allSettled([
        apiRequest("/user/revoke", {}, credentials.accessToken),
        dependencies.clearCredentials(),
      ]);
      throw new OperationError("PAIRING_STORAGE_FAILED");
    }
    return credentials;
  }

  async function access(): Promise<StoredAccess> {
    const version = accountVersion;
    const stored = await dependencies.readAccess();
    if (version !== accountVersion) throw new OperationError("BUSY");
    if (stored && stored.accessExpiresAt > Date.now() + 30_000) return stored;
    if (pendingRefresh) return pendingRefresh;
    pendingRefresh = (async () => {
      const refresh = await dependencies.readRefresh();
      if (version !== accountVersion) throw new OperationError("BUSY");
      if (!refresh || refresh.refreshExpiresAt <= Date.now()) {
        if (refresh) await dependencies.clearCredentials();
        throw new OperationError("NOT_CONNECTED");
      }
      const response = await apiRequest("/user/refresh", {
        refreshToken: refresh.refreshToken,
      });
      if (response.status === 401) {
        await dependencies.clearCredentials();
        throw new OperationError("NOT_CONNECTED");
      }
      return saveResponse(response);
    })();
    try {
      return await pendingRefresh;
    } finally {
      pendingRefresh = undefined;
    }
  }

  async function exchangeCallback(responseUrl: string, verifier: string, state: string): Promise<ConnectionStatus> {
    const code = pairingCallbackCode(responseUrl, dependencies.redirectUri, state);
    if (!code || !isProof(verifier)) throw new OperationError("CALLBACK_REJECTED");
    const previous = await dependencies.readAccess();
    const deviceId = await dependencies.getDeviceId();
    if (!isRequestId(deviceId)) throw new OperationError("PAIRING_FAILED");
    let exchangeResponse: Response;
    try {
      exchangeResponse = await apiRequest("/user/setupConnection", {
        code,
        codeVerifier: verifier,
        redirectUri: dependencies.redirectUri,
        deviceId,
        ...(dependencies.deviceLabel
          ? { deviceLabel: dependencies.deviceLabel }
          : {}),
      });
    } catch {
      throw new OperationError("PAIRING_NETWORK_ERROR");
    }
    if (!exchangeResponse.ok) throw new OperationError("PAIRING_EXCHANGE_FAILED");
    const credentials = await saveResponse(exchangeResponse);
    if (previous && previous.sessionId !== credentials.sessionId) {
      // A failed old-session revoke must not overwrite the newly stored account.
      await apiRequest("/user/revoke", {}, previous.accessToken).catch(
        () => undefined,
      );
    }
    return { connected: true, accountLabel: credentials.accountLabel };
  }

  async function runPairing(operation: () => Promise<ConnectionStatus>): Promise<ConnectionStatus> {
    if (pendingPairing || pendingRefresh || disconnecting)
      throw new OperationError("BUSY");
    accountVersion++;
    pendingPairing = operation();
    let connected = false;
    try {
      const result = await pendingPairing;
      connected = true;
      return result;
    } catch (error) {
      throw error instanceof OperationError
        ? error
        : new OperationError("PAIRING_FAILED");
    } finally {
      pendingPairing = undefined;
      // Listeners may immediately ask for status. Release the pairing guard first.
      if (connected)
        void Promise.resolve().then(() => dependencies.accountChanged?.()).catch(() => undefined);
    }
  }

  function completePairing(responseUrl: string, verifier: string, state: string) {
    return runPairing(() => exchangeCallback(responseUrl, verifier, state));
  }

  function startPairing(): Promise<ConnectionStatus> {
    return runPairing(async () => {
      const state = randomProof();
      const verifier = randomProof();
      const authorization = new URL("/connect", dependencies.webOrigin);
      authorization.searchParams.set("state", state);
      authorization.searchParams.set("codeChallenge", await hashProof(verifier));
      authorization.searchParams.set("redirectUri", dependencies.redirectUri);
      return exchangeCallback(await authorize(authorization.href), verifier, state);
    });
  }

  async function authenticatedRequest(
    path: string,
    body?: unknown,
  ): Promise<Response> {
    if (pendingPairing || disconnecting) throw new OperationError("BUSY");
    const version = accountVersion;
    const token = await access();
    if (version !== accountVersion) throw new OperationError("BUSY");
    const response = await apiRequest(path, body, token.accessToken);
    if (version !== accountVersion) throw new OperationError("BUSY");
    // Do not automatically replay a potentially billable request.
    if (response.status === 401) {
      await dependencies.clearCredentials();
      throw new OperationError("NOT_CONNECTED");
    }
    return response;
  }

  async function status(): Promise<ConnectionStatus> {
    const version = accountVersion;
    if (!(await dependencies.readRefresh())) return { connected: false };
    try {
      const response = await authenticatedRequest("/user/session");
      if (!response.ok) throw new Error("Unavailable");
      const result = (await response.json()) as ConnectionStatus;
      if (version !== accountVersion) throw new OperationError("BUSY");
      if (
        result.connected !== true ||
        typeof result.accountLabel !== "string" ||
        result.accountLabel.length > 254
      )
        throw new Error("Invalid response");
      return { connected: true, accountLabel: result.accountLabel };
    } catch (error) {
      if (error instanceof OperationError && error.code === "NOT_CONNECTED")
        return { connected: false };
      throw error;
    }
  }

  async function disconnect(): Promise<void> {
    if (pendingPairing || pendingRefresh || disconnecting)
      throw new OperationError("BUSY");
    disconnecting = true;
    accountVersion++;
    try {
      if (await dependencies.readRefresh()) {
        try {
          const token = await access();
          const response = await apiRequest(
            "/user/revoke",
            {},
            token.accessToken,
          );
          if (!response.ok && response.status !== 401)
            throw new Error("Could not revoke connection");
        } catch (error) {
          if (!(
            error instanceof OperationError && error.code === "NOT_CONNECTED"
          ))
            throw error;
        }
      }
      await dependencies.clearCredentials();
    } finally {
      disconnecting = false;
    }
  }
  return {
    startPairing,
    completePairing,
    status,
    disconnect,
    authenticatedRequest,
    isPairing: () => !!pendingPairing,
  };
}
