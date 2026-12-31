import { expect, test } from "bun:test";
import nextConfig from "../next.config";
import { isDesktopSignIn, safeReturnTo } from "../utils/extension-client";

const connect = (redirectUri: string) =>
  "/connect?" + new URLSearchParams({ state: "s", codeChallenge: "c", redirectUri });
const extension = `https://${"a".repeat(32)}.chromiumapp.org/callback`;

test("only a sign-in started by Asc Desktop skips the dashboard and the extension", () => {
  expect(isDesktopSignIn(connect("http://127.0.0.1:51234/callback"))).toBe(true);
  for (const returnTo of [
    "/dashboard",
    "/connect",
    connect(extension),
    connect("http://localhost:51234/callback"),
    "/dashboard?redirectUri=http://127.0.0.1:51234/callback",
  ])
    expect(isDesktopSignIn(returnTo)).toBe(false);
});

test("the way back to the app survives signing in, also when its request is damaged", () => {
  const back = connect("http://127.0.0.1:51234/callback");
  expect(safeReturnTo(back)).toBe(back);
  // The connect page then asks to start again from the app. It never leads to the dashboard.
  expect(safeReturnTo("/connect?state=broken")).toBe("/connect?state=broken");
});

test("nothing leads to the hidden dashboard", async () => {
  for (const returnTo of [null, "/dashboard", "/dashboard/settings", "/other"])
    expect(safeReturnTo(returnTo)).toBe("/");
  expect(await nextConfig.redirects!()).toEqual([
    { source: "/dashboard/:path*", destination: "/", permanent: false },
  ]);
});
