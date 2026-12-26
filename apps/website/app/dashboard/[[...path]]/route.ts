import { isExtensionId } from "@asc/contracts";
import { html } from "@/generated/dashboard";
import { readTheme } from "@/utils/account-settings";
import { auth } from "@/utils/auth-server";
import { extensionStore } from "@/utils/extension-download";

const redirect = (location: string) =>
  new Response(null, { status: 307, headers: { Location: location } });

/**
 * The page of Asc Desktop, prepared by scripts/build-dashboard.ts. It is a document of its
 * own, because React and the styles of the website have no part in it.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ path?: string[] }> },
) {
  const session = await auth.api.getSession({
    headers: request.headers,
    query: { disableCookieCache: true },
  });
  if (!session) return redirect("/login");
  const path = (await params).path?.join("/");
  // Old addresses, such as /dashboard/models, are parts of this page now.
  if (path && path !== "settings") return redirect("/dashboard");
  const extension = process.env.NEXT_PUBLIC_ASC_EXTENSION_ID;
  const theme = await readTheme(session.user.id);
  return new Response(
    html
      .replace("{{theme}}", theme)
      .replace("{{extension}}", isExtensionId(extension) ? extension : "")
      .replace("{{extension-store}}", extensionStore()),
    { headers: { "Content-Type": "text/html; charset=utf-8" } },
  );
}
