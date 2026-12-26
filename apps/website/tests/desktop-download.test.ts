import { expect, test } from "bun:test";
import { desktopDownload } from "../utils/desktop-download";
import { RELEASES_PAGE } from "../utils/releases";

const response = (body: unknown, status = 200) =>
  (async () => Response.json(body, { status })) as unknown as typeof fetch;

function release(version: string, ...suffixes: string[]) {
  return {
    assets: suffixes.map((suffix) => {
      const name = `Asc.Desktop_${version}_${suffix}`;
      return { name, browser_download_url: `${RELEASES_PAGE}/download/v${version}/${name}` };
    }),
  };
}

test("each desktop download selects the correct installer, never a signature or updater", async () => {
  const files = {
    "Asc-windows-x64.exe": "x64-setup.exe",
    "Asc-macos-arm64.dmg": "aarch64.dmg",
    "Asc-macos-x64.dmg": "x64.dmg",
    "Asc-linux-x64.AppImage": "amd64.AppImage",
    "Asc-linux-x64.deb": "amd64.deb",
  };
  const load = response([
    { ...release("1.2.0", ...Object.values(files)), draft: true },
    { ...release("1.1.0", ...Object.values(files)), prerelease: true },
    release("1.0.0", "x64-setup.exe.sig", "amd64.AppImage.sig", "aarch64.app.tar.gz", "x64.app.tar.gz"),
    release("0.8.0", ...Object.values(files)),
    release("0.7.0", ...Object.values(files)),
  ]);
  for (const [file, suffix] of Object.entries(files)) {
    expect(await desktopDownload(file, load)).toBe(
      `${RELEASES_PAGE}/download/v0.8.0/Asc.Desktop_0.8.0_${suffix}`,
    );
  }
});

test("rejects unknown filenames and falls back to releases if GitHub cannot supply a trusted asset", async () => {
  const file = "Asc-windows-x64.exe";
  const wrongOrigin = release("0.8.0", "x64-setup.exe");
  wrongOrigin.assets[0].browser_download_url = "https://example.org/" + wrongOrigin.assets[0].name;
  expect(await desktopDownload("../foo.exe", response([]))).toBeNull();
  for (const load of [response([]), response([wrongOrigin]), response({}, 403), response({})]) {
    expect(await desktopDownload(file, load)).toBe(RELEASES_PAGE);
  }
});
