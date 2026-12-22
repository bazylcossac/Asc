"use server";

import { headers } from "next/headers";
import { createSessionManagement } from "@asc/auth/management";
import { auth, authDatabase } from "@/utils/auth-server";
import { isAccountMutationAllowed } from "@/utils/account-authorization";

const management = createSessionManagement((sql, values) =>
  authDatabase.query(sql, values),
);

async function identity(mutation: boolean) {
  const incoming = await headers();
  if (
    mutation &&
    !isAccountMutationAllowed(incoming, auth.options.baseURL as string)
  )
    throw new Error("Request not authorized");
  const session = await auth.api.getSession({
    headers: incoming,
    query: { disableCookieCache: true },
  });
  if (!session) throw new Error("Sign in to manage your sessions");
  return session;
}

export async function listAccountSessions() {
  try {
    const session = await identity(false);
    return {
      ok: true as const,
      sessions: await management.list(session.user.id, session.session.id),
    };
  } catch {
    return {
      ok: false as const,
      error: "Could not load sessions. Sign in again or retry.",
    };
  }
}

export async function revokeAccountSession(input: unknown) {
  try {
    const session = await identity(true);
    if (!(await management.revoke(session.user.id, input)))
      return {
        ok: false as const,
        error: "Session not found. Refresh the list.",
      };
    return { ok: true as const };
  } catch {
    return {
      ok: false as const,
      error: "Could not revoke the session. Retry when Asc is available.",
    };
  }
}

export async function revokeOtherAccountSessions() {
  try {
    const session = await identity(true);
    await management.revokeOthers(session.user.id, session.session.id);
    return { ok: true as const };
  } catch {
    return {
      ok: false as const,
      error: "Could not revoke sessions. Please retry.",
    };
  }
}
