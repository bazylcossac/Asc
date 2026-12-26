import { newestAsset, releases, RELEASES_PAGE } from "./releases";

// Tauri includes the version in the name. macOS updater archives are not installers.
const suffixes = {
  "Asc-windows-x64.exe": "_x64-setup.exe",
  "Asc-macos-arm64.dmg": "_aarch64.dmg",
  "Asc-macos-x64.dmg": "_x64.dmg",
  "Asc-linux-x64.AppImage": "_amd64.AppImage",
  "Asc-linux-x64.deb": "_amd64.deb",
};

export type Installer = keyof typeof suffixes;

export async function desktopDownload(file: string, load: typeof fetch = fetch) {
  if (!Object.hasOwn(suffixes, file)) return null;
  const suffix = suffixes[file as Installer];
  const stable = (await releases(load)).filter((release) => !release.prerelease);
  return newestAsset(stable, (name) => name.startsWith("Asc.Desktop_") && name.endsWith(suffix))
    ?? RELEASES_PAGE;
}
