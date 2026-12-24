import { parseWebOrigin } from "@asc/contracts";

export function logAuthEvent(level: string, ...details: unknown[]) {
  void details;
  // Provider responses and database exceptions can contain credentials or PII.
  if (level === "error") console.error("Asc authentication service error");
  else if (level === "warn") console.warn("Asc authentication service warning");
}

/** Validate public origins and server secrets before constructing the auth issuer. */
export function authConfiguration(
  environment: Record<string, string | undefined>,
) {
  const production = environment.NODE_ENV === "production";
  if (production && !environment.NEXT_PUBLIC_BASE_URL)
    throw new Error("NEXT_PUBLIC_BASE_URL is required in production");
  const baseURL = parseWebOrigin(
    environment.BETTER_AUTH_URL || (production ? "" : "http://localhost:3000"),
    !production,
  );
  if (
    environment.NEXT_PUBLIC_BASE_URL &&
    parseWebOrigin(environment.NEXT_PUBLIC_BASE_URL, !production) !== baseURL
  )
    throw new Error("Auth and website origins must match");
  const secret = environment.BETTER_AUTH_SECRET;
  if (!secret || new TextEncoder().encode(secret).length < 32)
    throw new Error("BETTER_AUTH_SECRET must contain at least 32 bytes");
  if (!environment.GOOGLE_CLIENT_ID || !environment.GOOGLE_CLIENT_SECRET)
    throw new Error("Google OAuth configuration is required");
  return {
    baseURL,
    secret,
    trustedOrigins: [baseURL],
    onAPIError: { errorURL: `${baseURL}/login` },
    logger: { level: "warn" as const, log: logAuthEvent },
    disabledPaths: ["/list-sessions"], // Our account UI lists opaque IDs, never session bearer tokens.
    session: {
      expiresIn: 7 * 24 * 60 * 60,
      updateAge: 24 * 60 * 60,
      cookieCache: { enabled: false }, // SQL revocation must take effect on the next request.
    },
    account: {
      encryptOAuthTokens: true,
      accountLinking: {
        enabled: true,
        disableImplicitLinking: true,
        allowDifferentEmails: false,
        allowUnlinkingAll: false,
      },
    },
    advanced: {
      useSecureCookies: production,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax" as const,
        secure: production,
      },
    },
    rateLimit: {
      enabled: true,
      storage: "database" as const,
      window: 60,
      max: 60,
    },
    socialProviders: {
      google: {
        clientId: environment.GOOGLE_CLIENT_ID,
        clientSecret: environment.GOOGLE_CLIENT_SECRET,
        prompt: "select_account" as const,
      },
      ...(environment.GITHUB_CLIENT_ID && environment.GITHUB_CLIENT_SECRET
        ? {
            github: {
              clientId: environment.GITHUB_CLIENT_ID,
              clientSecret: environment.GITHUB_CLIENT_SECRET,
            },
          }
        : {}),
    },
  };
}
