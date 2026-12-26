import { newestAsset, releases, RELEASES_PAGE, type Release } from "./releases";
export { RELEASES_PAGE };
/** The package for hosted Asc. asc-builds.yml adds it to a release when its addresses are set. */
const PACKAGE = "asc-extension.zip";

/** The package of the newest release that has one. GitHub lists the newest release first. */
export function newestPackage(releases: Release[]): string | undefined {
  return newestAsset(releases, (name) => name === PACKAGE);
}

/**
 * GitHub's own /releases/latest/download fails when the latest release lacks this file.
 * When GitHub does not answer, its page with all the files still helps.
 */
export async function extensionDownload(load: typeof fetch = fetch): Promise<string> {
  return newestPackage(await releases(load)) ?? RELEASES_PAGE;
}

/** The page in the Chrome Web Store, once the extension is there. */
export function extensionStore(address = process.env.ASC_EXTENSION_STORE_URL): string {
  return address && /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)\/[\w\-./]+$/.test(address)
    ? address
    : "";
}
