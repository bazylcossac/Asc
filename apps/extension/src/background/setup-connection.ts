import type { ExtensionSetupResult, SetupConnectionResponse } from "@asc/contracts";
import { normalizeDeviceId } from "../lib/device";

type Dependencies = {
  baseUrl: string;
  getStored: () => Promise<{ deviceId?: unknown; settings?: unknown }>;
  saveStored: (items: Record<string, unknown>) => Promise<void>;
  request: (url: string, options: RequestInit) => Promise<Response>;
  createDeviceId: () => string;
};

export async function setupConnection(
  token: string,
  dependencies: Dependencies,
): Promise<Extract<ExtensionSetupResult, { ok: true }>> {
  const setupToken = token.trim();
  if (!setupToken) throw new Error("Enter a setup token from the Asc website.");

  const stored = await dependencies.getStored();
  const deviceId = normalizeDeviceId(stored.deviceId) ?? dependencies.createDeviceId();
  const response = await dependencies.request(`${dependencies.baseUrl}/user/setupConnection`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ setupToken, deviceId }),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null) as { error?: unknown } | null;
    throw new Error(typeof error?.error === "string"
      ? error.error
      : `Connection failed (${response.status}). Please generate a new setup token.`);
  }

  const result: SetupConnectionResponse = await response.json();
  if (!result || typeof result.accessToken !== "string" || !result.accessToken ||
      typeof result.refreshToken !== "string" || !result.refreshToken ||
      typeof result.expireIn !== "number" || !Number.isFinite(result.expireIn) ||
      typeof result.sessionId !== "string" || !result.sessionId) {
    throw new Error("The server returned an invalid connection response.");
  }

  await dependencies.saveStored({
    tokens: result,
    deviceId,
    settings: stored.settings ?? { popup: "", extension: "" },
  });
  return { ok: true, deviceId, sessionId: result.sessionId };
}
