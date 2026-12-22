import {
  parsePairingRequest,
  getRedirectExtensionId,
  isExtensionId,
  parseWebOrigin,
  type PairingRequest,
} from "@asc/contracts";

interface Dependencies {
  origin: string;
  extensionIds: string;
  getUser: () => Promise<{ id: string; sessionId?: string } | null>;
  issue: (
    userId: string,
    request: PairingRequest,
    allowedIds: string[],
    sourceSessionId?: string,
  ) => Promise<{ redirectUrl: string }>;
}
export type AuthorizationResult =
  { ok: true; redirectUrl: string } | { ok: false; error: string };

/** The session determines the account. Neither a query string nor RPC may choose userId. */
export async function authorizeExtension(
  input: unknown,
  headers: Headers,
  dependencies: Dependencies,
): Promise<AuthorizationResult> {
  const failure: AuthorizationResult = {
    ok: false,
    error:
      "Could not authorize this connection. Sign in and start again from the extension.",
  };
  try {
    const origin = parseWebOrigin(
      dependencies.origin,
      process.env.NODE_ENV !== "production",
    );
    if (headers.get("origin") !== origin) return failure;
    const request = parsePairingRequest(input);
    const allowedIds = dependencies.extensionIds
      .split(",")
      .map((id) => id.trim())
      .filter(isExtensionId);
    if (
      !request ||
      !allowedIds.includes(getRedirectExtensionId(request.redirectUri)!)
    )
      return failure;
    const user = await dependencies.getUser();
    if (!user?.id) return failure;
    const grant = user.sessionId
      ? await dependencies.issue(user.id, request, allowedIds, user.sessionId)
      : await dependencies.issue(user.id, request, allowedIds);
    return { ok: true, redirectUrl: grant.redirectUrl };
  } catch {
    return failure;
  }
}
