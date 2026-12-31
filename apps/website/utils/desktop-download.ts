export const RELEASES_PAGE = "https://github.com/bazylcossac/Asc/releases";

// Tauri includes the version in the name. macOS updater archives are not installers.
const suffixes = {
  "Asc-windows-x64.exe": "_x64-setup.exe",
  "Asc-macos-arm64.dmg": "_aarch64.dmg",
  "Asc-macos-x64.dmg": "_x64.dmg",
  "Asc-linux-x64.AppImage": "_amd64.AppImage",
  "Asc-linux-x64.deb": "_amd64.deb",
};

export type Installer = keyof typeof suffixes;

/**
 * The latest stable version. The page redirects to its tag, and unlike the API of GitHub it has
 * no limit of 60 requests an hour for all websites on the same server.
 */
async function latestVersion(load: typeof fetch): Promise<string | undefined> {
  try {
    const response = await load(`${RELEASES_PAGE}/latest`, {
      method: "HEAD",
      redirect: "manual",
      // The data cache of Next.js gives the old answer once more after it expires. On a quiet
      // website that was a version from weeks ago.
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    const tag = response.headers.get("location")?.split(`${RELEASES_PAGE}/tag/v`)[1];
    return tag && /^\d+\.\d+\.\d+$/.test(tag) ? tag : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The address of an installer in the latest release, which asc-builds.yml publishes only with
 * all of them. `null` for a file that Asc does not have.
 */
export async function desktopDownload(file: string, load: typeof fetch = fetch) {
  if (!Object.hasOwn(suffixes, file)) return null;
  const version = await latestVersion(load);
  // The page with all the files still helps.
  if (!version) return { url: RELEASES_PAGE, found: false };
  const name = `Asc.Desktop_${version}${suffixes[file as Installer]}`;
  return { url: `${RELEASES_PAGE}/download/v${version}/${name}`, found: true };
}
