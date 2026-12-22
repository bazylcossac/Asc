import { Suspense } from "react";
import LoginForm from "@/features/Connect/components/LoginForm";

async function LoginContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  return (
    <LoginForm
      githubEnabled={
        !!(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET)
      }
      errorMessage={
        params.error
          ? "Sign-in could not be completed. Retry using the provider linked to your account."
          : ""
      }
    />
  );
}
export default function LoginPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <Suspense fallback={<p role="status">Loading sign-in…</p>}>
      <LoginContent {...props} />
    </Suspense>
  );
}
