import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/utils/auth-server";
import { Suspense } from "react";
import DashboardHeader from "@/features/Dashboard/components/Header/DashboardHeader";
import Navbar from "@/features/Dashboard/components/Navbar/Navbar";
import type { PropsWithChildren } from "react";

async function AuthorizedDashboard({ children }: PropsWithChildren) {
  const incoming = await headers();
  let session;
  try {
    session = await auth.api.getSession({
      headers: incoming,
      query: { disableCookieCache: true },
    });
  } catch {
    return (
      <p role="alert" className="p-6">
        Sign-in is temporarily unavailable. Refresh this page to retry.
      </p>
    );
  }
  if (!session) redirect("/login");
  return (
    <div className="grid grid-cols-[1fr] md:grid-cols-[200px_1fr] grid-rows-[auto_1fr] h-screen w-screen gap-0">
      <Navbar />
      <DashboardHeader />
      <div className="md:row-start-2 md:col-start-2 md:col-end-3">
        {children}
      </div>
    </div>
  );
}

export default function DashboardLayout({ children }: PropsWithChildren) {
  return (
    <Suspense fallback={<p role="status">Checking your account…</p>}>
      <AuthorizedDashboard>{children}</AuthorizedDashboard>
    </Suspense>
  );
}
