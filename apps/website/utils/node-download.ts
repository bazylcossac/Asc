export const NODE_PAGE = "https://nodejs.org/en/download";
const DIST = "https://nodejs.org/dist";

/** The files that open an installer. Linux has none. */
const INSTALLERS = new Map([
  ["mac", { listed: "osx-x64-pkg", file: (version: string) => `node-${version}.pkg` }],
  ["windows", { listed: "win-x64-msi", file: (version: string) => `node-${version}-x64.msi` }],
]);

interface Release {
  version?: string;
  lts?: string | false;
  files?: string[];
}

/** The installer of the newest long-term version. The page of Node.js helps when there is none. */
export async function nodeDownload(system: string | null, load: typeof fetch = fetch): Promise<string> {
  const installer = INSTALLERS.get(system ?? "");
  if (!installer) return NODE_PAGE;
  try {
    const response = await load(`${DIST}/index.json`, {
      signal: AbortSignal.timeout(5000),
      next: { revalidate: 86_400 },
    });
    if (!response.ok) return NODE_PAGE;
    // Node.js lists the newest version first.
    const release = ((await response.json()) as Release[]).find(
      ({ lts, files }) => lts && files?.includes(installer.listed),
    );
    if (release?.version && /^v\d+\.\d+\.\d+$/.test(release.version))
      return `${DIST}/${release.version}/${installer.file(release.version)}`;
  } catch {}
  return NODE_PAGE;
}
