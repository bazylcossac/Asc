import { deleteAccount } from "@asc/auth/accounts";
import { auth, authDatabase } from "@/utils/auth-server";
import { isAccountMutationAllowed } from "@/utils/account-authorization";
import { deletionProblem } from "@/utils/account-deletion-check";

const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Takes `{ email }`, which the user typed to confirm. */
export async function removeAccount(request: Request) {
  if (!isAccountMutationAllowed(request.headers, auth.options.baseURL as string))
    return reply({ error: "Request not authorized." }, 403);
  try {
    const session = await auth.api.getSession({
      headers: request.headers,
      query: { disableCookieCache: true },
    });
    if (!session) return reply({ error: "Sign in to delete your account." }, 401);
    const body = await request.json().catch(() => null);
    const problem = deletionProblem(
      session.user.email,
      session.session.createdAt,
      body?.email,
    );
    if (problem) return reply({ error: problem }, 403);
    await deleteAccount(
      (sql, values) => authDatabase.query(sql, values),
      session.user.id,
    );
    return reply({ ok: true });
  } catch {
    return reply({ error: "Could not delete the account. Please retry." }, 503);
  }
}
