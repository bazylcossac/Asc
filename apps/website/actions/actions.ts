"use server";

import { headers } from "next/headers";
import { issuePairingGrant } from "@asc/auth";
import { auth, authDatabase } from "@/utils/auth-server";
import { authorizeExtension } from "@/utils/extension-authorization";

export async function approveExtensionConnection(input: unknown) {
  return authorizeExtension(input, await headers(), {
    origin: process.env.NEXT_PUBLIC_BASE_URL || "http://localhost:3000",
    extensionIds:
      process.env.ASC_EXTENSION_IDS ||
      process.env.NEXT_PUBLIC_ASC_EXTENSION_ID ||
      "",
    getUser: async () => {
      const session = await auth.api.getSession({
        headers: await headers(),
        query: { disableCookieCache: true },
      });
      return session
        ? { id: session.user.id, sessionId: session.session.id }
        : null;
    },
    issue: (userId, request, allowedIds, sourceSessionId) =>
      issuePairingGrant(
        (sql, values) => authDatabase.query(sql, values),
        userId,
        request,
        allowedIds,
        Date.now(),
        sourceSessionId,
      ),
  });
}
