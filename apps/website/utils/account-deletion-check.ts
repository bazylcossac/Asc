/**
 * Asc has no passwords, so a new sign-in with Google or GitHub proves who is asking. A browser
 * that was left signed in is not enough.
 */
const RECENT_MS = 10 * 60_000;

export const signedInRecently = (signedInAt: Date | string, now = Date.now()) =>
  now - new Date(signedInAt).getTime() < RECENT_MS;

/** Says why the account cannot be deleted now. */
export function deletionProblem(
  email: string,
  signedInAt: Date | string,
  typed: unknown,
  now = Date.now(),
): string | undefined {
  if (
    typeof typed !== "string" ||
    typed.trim().toLowerCase() !== email.toLowerCase()
  )
    return "Type the email of this account.";
  if (!signedInRecently(signedInAt, now))
    return "Sign out and sign in again, then delete the account.";
}
