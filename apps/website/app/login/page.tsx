import { Suspense } from "react";
import AuthScreen from "@/components/AuthScreen/AuthScreen";
import { T } from "@/lang/LanguageProvider";
import LoginForm from "@/features/Connect/components/LoginForm";
import { isDesktopSignIn, safeReturnTo } from "@/utils/extension-client";
import { readProvider, signInError, signInMethods } from "@/utils/sign-in-methods";

async function LoginContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const methods = signInMethods();
  const chosen = readProvider(params.provider);
  const returnTo = safeReturnTo(
    typeof params.returnTo === "string" ? params.returnTo : null,
  );
  return (
    <LoginForm
      desktop={isDesktopSignIn(returnTo)}
      githubEnabled={methods.includes("github")}
      chosen={
        chosen && methods.includes(chosen) && !params.error ? chosen : undefined
      }
      errorMessage={
        params.error ? signInError([params.error].flat().at(-1)) : ""
      }
    />
  );
}
export default function LoginPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <AuthScreen>
      <Suspense fallback={<p role="status"><T>Loading sign-in…</T></p>}>
        <LoginContent {...props} />
      </Suspense>
    </AuthScreen>
  );
}
