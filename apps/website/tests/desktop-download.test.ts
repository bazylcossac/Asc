import { expect, test } from "bun:test";
import { GET } from "../app/download/desktop/route";
import { desktopDownload, RELEASES_PAGE } from "../utils/desktop-download";

const answer = (location?: string, status = 302) =>
  (async () => new Response(null, { status, headers: location ? { location } : {} })) as unknown as typeof fetch;

test("each desktop download is the installer of the latest release", async () => {
  const files = {
    "Asc-windows-x64.exe": "x64-setup.exe",
    "Asc-macos-arm64.dmg": "aarch64.dmg",
    "Asc-macos-x64.dmg": "x64.dmg",
    "Asc-linux-x64.AppImage": "amd64.AppImage",
    "Asc-linux-x64.deb": "amd64.deb",
  };
  for (const [file, suffix] of Object.entries(files))
    expect(await desktopDownload(file, answer(`${RELEASES_PAGE}/tag/v0.10.0`))).toEqual({
      url: `${RELEASES_PAGE}/download/v0.10.0/Asc.Desktop_0.10.0_${suffix}`,
      found: true,
    });
});

test("asks GitHub every time, because a kept answer once led to an old version", async () => {
  let options: RequestInit | undefined;
  await desktopDownload("Asc-windows-x64.exe", (async (_: string, init: RequestInit) => {
    options = init;
    return new Response();
  }) as unknown as typeof fetch);
  expect(options).toMatchObject({ cache: "no-store", redirect: "manual" });
});

test("rejects unknown filenames and falls back to the releases page", async () => {
  const file = "Asc-windows-x64.exe";
  expect(await desktopDownload("../foo.exe", answer())).toBeNull();
  expect(await desktopDownload("constructor", answer())).toBeNull();
  const offline = (async () => {
    throw new Error("offline");
  }) as unknown as typeof fetch;
  for (const load of [
    offline,
    answer(undefined, 200),
    answer(undefined, 429),
    answer(RELEASES_PAGE),
    answer("https://example.org/tag/v1.0.0"),
    answer(`${RELEASES_PAGE}/tag/v1.0.0/../../x`),
    answer(`${RELEASES_PAGE}/tag/v1.0.0-beta`),
  ])
    expect(await desktopDownload(file, load)).toEqual({ url: RELEASES_PAGE, found: false });
});

test("only a found installer is kept by the CDN", async () => {
  const before = globalThis.fetch;
  const get = (file: string) => GET(new Request(`https://asc.example/download/desktop?file=${file}`));
  try {
    globalThis.fetch = answer(`${RELEASES_PAGE}/tag/v1.2.3`);
    const found = await get("Asc-macos-arm64.dmg");
    expect(found.status).toBe(307);
    expect(found.headers.get("location")).toEndWith("/v1.2.3/Asc.Desktop_1.2.3_aarch64.dmg");
    expect(found.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=300");
    globalThis.fetch = answer();
    expect((await get("Asc-macos-arm64.dmg")).headers.get("cache-control")).toBe("no-store");
    expect((await get("other.exe")).status).toBe(404);
  } finally {
    globalThis.fetch = before;
  }
});
