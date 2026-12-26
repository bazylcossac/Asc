import { createAccountSettings } from "@asc/auth/settings";
import { parseAccountSettings } from "@asc/contracts";
import { auth, authDatabase } from "@/utils/auth-server";
import { isAccountMutationAllowed } from "@/utils/account-authorization";

const store = createAccountSettings((sql, values) =>
  authDatabase.query(sql, values),
);
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

const userOf = async (request: Request) =>
  (
    await auth.api.getSession({
      headers: request.headers,
      query: { disableCookieCache: true },
    })
  )?.user.id;

/** The theme goes into the dashboard itself, so its first paint has the right colors and picture. */
export async function readTheme(userId: string): Promise<string> {
  const { theme = "" } = await store.read(userId).catch(() => ({ theme: undefined }));
  return /^[a-z]+$/.test(theme) ? theme : "";
}

/** The dashboard uses this while Asc Desktop has no account of its own. */
export async function readSettings(request: Request) {
  try {
    const userId = await userOf(request);
    if (!userId) return reply({ error: "Sign in to sync settings." }, 401);
    return reply({ settings: await store.read(userId) });
  } catch {
    return reply({ error: "Could not load settings." }, 503);
  }
}

export async function saveSettings(request: Request) {
  if (!isAccountMutationAllowed(request.headers, auth.options.baseURL as string))
    return reply({ error: "Request not authorized." }, 403);
  try {
    const userId = await userOf(request);
    if (!userId) return reply({ error: "Sign in to sync settings." }, 401);
    const body = await request.json().catch(() => null);
    const change = parseAccountSettings(body?.settings);
    if (!change) return reply({ error: "Unknown settings." }, 400);
    return reply({ settings: await store.save(userId, change) });
  } catch {
    return reply({ error: "Could not save settings." }, 503);
  }
}
