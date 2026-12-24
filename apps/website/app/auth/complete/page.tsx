import { Suspense } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/utils/auth-server";
import { safeReturnTo } from "@/utils/extension-client";
import AuthScreen from "@/components/AuthScreen/AuthScreen";
import SignInComplete from "@/features/Connect/components/SignInComplete";

async function Completion({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const returnTo = safeReturnTo(
    typeof params.returnTo === "string" ? params.returnTo : null,
  );
  const incoming = await headers();
  let session;
  try {
    session = await auth.api.getSession({
      headers: incoming,
      query: { disableCookieCache: true },
    });
  } catch {
    return (
      <p role="alert">
        Could not verify sign-in. Please refresh this page to retry.
      </p>
    );
  }
  if (!session) redirect(`/login?returnTo=${encodeURIComponent(returnTo)}`);
  return <SignInComplete returnTo={returnTo} />;
}

export default function CompletePage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <AuthScreen>
      <Suspense fallback={<p role="status">Completing sign-in…</p>}>
        <Completion {...props} />
      </Suspense>
    </AuthScreen>
  );
}
