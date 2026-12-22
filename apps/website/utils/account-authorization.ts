import { parseWebOrigin } from "@asc/contracts";

export function isAccountMutationAllowed(
  requestHeaders: Headers,
  origin: string,
): boolean {
  try {
    return (
      requestHeaders.get("origin") ===
      parseWebOrigin(origin, process.env.NODE_ENV !== "production")
    );
  } catch {
    return false;
  }
}
