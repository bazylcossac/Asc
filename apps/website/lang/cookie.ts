/** The language that the user picked. Without it the website follows the browser. */
export const LANGUAGE_COOKIE = "language";

/** What to write to `document.cookie`. Nothing goes back to the language of the browser. */
export const languageCookie = (code: string | null) =>
  `${LANGUAGE_COOKIE}=${code ?? ""}; path=/; max-age=${code ? 31_536_000 : 0}; samesite=lax`;
