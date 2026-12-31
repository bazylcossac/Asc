import type { NextConfig } from "next";

// Next.js puts its own scripts and styles in the page, so inline code has to stay allowed here.
// The development server also needs eval and a WebSocket, so there only framing is forbidden.
const pages =
  process.env.NODE_ENV === "production"
    ? "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    : "frame-ancestors 'none'";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  cacheComponents: true,
  partialPrefetching: true,
  reactStrictMode: false,
  transpilePackages: ["@asc/contracts", "@asc/auth", "@asc/proxy"],
  // The dashboard is not public yet. This runs before proxy.ts and the page, so nobody reaches
  // them. The redirect is temporary, because browsers would remember a permanent one.
  async redirects() {
    return [{ source: "/dashboard/:path*", destination: "/", permanent: false }];
  },
  async headers() {
    const strict = (source: string, policy: string) => ({
      source,
      headers: [
        { key: "Content-Security-Policy", value: policy },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Cache-Control", value: "no-store" },
      ],
    });
    // The last rule that matches a page wins.
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Content-Security-Policy", value: pages },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=()",
          },
        ],
      },
      ...["/connect", "/login", "/auth/complete"].map((source) =>
        strict(source, pages),
      ),
      // The dashboard reaches threads on the user's computer, so no foreign code may run in it.
      // On that computer, apps/connector waits for it at 127.0.0.1.
      strict(
        "/dashboard/:path*",
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' ws://127.0.0.1:*; form-action 'self'; base-uri 'self'; frame-ancestors 'none'",
      ),
    ];
  },
  serverExternalPackages: ["pg", "better-sqlite3"],
  images: {
    remotePatterns: [
      {
        hostname: "lh3.googleusercontent.com",
        protocol: "https",
      },
      {
        hostname: "avatars.githubusercontent.com",
        protocol: "https",
      },
    ],
  },
};

export default nextConfig;
