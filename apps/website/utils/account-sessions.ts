import { createSessionManagement } from "@asc/auth/management";
import { auth, authDatabase } from "@/utils/auth-server";
import { isAccountMutationAllowed } from "@/utils/account-authorization";

const management = createSessionManagement((sql, values) =>
  authDatabase.query(sql, values),
);
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

const sessionOf = (request: Request) =>
  auth.api.getSession({
    headers: request.headers,
    query: { disableCookieCache: true },
  });

export async function listSessions(request: Request) {
  try {
    const session = await sessionOf(request);
    if (!session) return reply({ error: "Sign in to manage your sessions." }, 401);
    return reply({
      sessions: await management.list(session.user.id, session.session.id),
    });
  } catch {
    return reply({ error: "Could not load sessions. Please retry." }, 503);
  }
}

/** Takes `{ kind, id }` of one session, or `{ others: true }` for all but this one. */
export async function revokeSessions(request: Request) {
  if (!isAccountMutationAllowed(request.headers, auth.options.baseURL as string))
    return reply({ error: "Request not authorized." }, 403);
  try {
    const session = await sessionOf(request);
    if (!session) return reply({ error: "Sign in to manage your sessions." }, 401);
    const target = await request.json().catch(() => null);
    if (target?.others === true) {
      await management.revokeOthers(session.user.id, session.session.id);
      return reply({ ok: true });
    }
    if (!(await management.revoke(session.user.id, target)))
      return reply({ error: "Session not found. Refresh the page." }, 404);
    return reply({ ok: true });
  } catch {
    return reply({ error: "Could not disconnect the session. Please retry." }, 503);
  }
}
