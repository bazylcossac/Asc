export const RELEASES_PAGE = "https://github.com/bazylcossac/Asc/releases";
const RELEASES_API = "https://api.github.com/repos/bazylcossac/Asc/releases?per_page=20";
/** The package for hosted Asc. asc-builds.yml adds it to a release when its addresses are set. */
const PACKAGE = "asc-extension.zip";

interface Release {
  draft?: boolean;
  assets?: { name?: string; browser_download_url?: string }[];
}

/** The package of the newest release that has one. GitHub lists the newest release first. */
export function newestPackage(releases: Release[]): string | undefined {
  for (const { draft, assets } of releases) {
    const url = assets?.find(({ name }) => name === PACKAGE)?.browser_download_url;
    if (!draft && url?.startsWith(`${RELEASES_PAGE}/download/`)) return url;
  }
}

/**
 * GitHub's own /releases/latest/download fails when the latest release lacks this file.
 * When GitHub does not answer, its page with all the files still helps.
 */
export async function extensionDownload(load: typeof fetch = fetch): Promise<string> {
  try {
    const response = await load(RELEASES_API, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "asc-website" },
      signal: AbortSignal.timeout(5000),
      // GitHub allows 60 of these requests an hour.
      next: { revalidate: 3600 },
    });
    if (response.ok) return newestPackage(await response.json()) ?? RELEASES_PAGE;
  } catch {}
  return RELEASES_PAGE;
}

/** The page in the Chrome Web Store, once the extension is there. */
export function extensionStore(address = process.env.ASC_EXTENSION_STORE_URL): string {
  return address && /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)\/[\w\-./]+$/.test(address)
    ? address
    : "";
}
