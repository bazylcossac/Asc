import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  reactStrictMode: false,
  transpilePackages: ["@asc/contracts", "@asc/auth", "@asc/proxy"],
  async headers() {
    const strict = (source: string, policy: string) => ({
      source,
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Content-Security-Policy", value: policy },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Cache-Control", value: "no-store" },
      ],
    });
    return [
      ...["/connect", "/login", "/auth/complete"].map((source) =>
        strict(source, "frame-ancestors 'none'"),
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
