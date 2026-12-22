import { type NextRequest, NextResponse } from "next/server";
import { auth } from "./utils/auth-server";

export async function proxy(request: NextRequest) {
  let session;
  try {
    session = await auth.api.getSession({
      headers: request.headers,
      query: { disableCookieCache: true },
    });
  } catch {
    return new NextResponse(
      "Sign-in is temporarily unavailable. Please retry.",
      {
        status: 503,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": "30",
          "Content-Type": "text/plain; charset=utf-8",
        },
      },
    );
  }

  if (!session) {
    const destination = new URL("/login", request.url);
    destination.searchParams.set(
      "returnTo",
      request.nextUrl.pathname + request.nextUrl.search,
    );
    return NextResponse.redirect(destination);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*"],
};
