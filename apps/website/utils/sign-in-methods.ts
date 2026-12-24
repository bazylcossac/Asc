export const signInProviders = ["google", "github"] as const;
export type SignInProvider = (typeof signInProviders)[number];

/** GitHub is optional, so it is offered only when this server has its keys. */
export function signInMethods(environment = process.env): SignInProvider[] {
  return environment.GITHUB_CLIENT_ID && environment.GITHUB_CLIENT_SECRET
    ? ["google", "github"]
    : ["google"];
}

export const readProvider = (value: unknown): SignInProvider | undefined =>
  signInProviders.find((provider) => provider === value);

/** Explains the codes that Better Auth adds to the address after a failed sign-in. */
export function signInError(code?: string): string {
  switch (code) {
    case "account_not_linked":
      return "An account with this email already exists. Sign in the way you did the first time.";
    case "access_denied":
      return "Sign-in was cancelled.";
    case "email_not_found":
      return "This account did not share an email address, so Asc cannot use it.";
    default:
      return "Sign-in could not be completed. Please try again.";
  }
}
