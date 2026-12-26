export const RELEASES_PAGE = "https://github.com/bazylcossac/Asc/releases";
const RELEASES_API = "https://api.github.com/repos/bazylcossac/Asc/releases?per_page=20";

export interface Release {
  draft?: boolean;
  prerelease?: boolean;
  assets?: { name?: string; browser_download_url?: string }[];
}

/** GitHub lists recent releases first. Only link to files in the Asc repository. */
export function newestAsset(releases: Release[], matches: (name: string) => boolean) {
  for (const { draft, assets } of releases) {
    if (draft) continue;
    for (const { name, browser_download_url: url } of assets ?? []) {
      if (name && matches(name) && url?.startsWith(`${RELEASES_PAGE}/download/`) && url.endsWith(`/${name}`))
        return url;
    }
  }
}

export async function releases(load: typeof fetch = fetch): Promise<Release[]> {
  try {
    const response = await load(RELEASES_API, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "asc-website" },
      signal: AbortSignal.timeout(5000),
      next: { revalidate: 3600 },
    });
    if (response.ok) {
      const body: unknown = await response.json();
      if (Array.isArray(body)) return body;
    }
  } catch {
    // The download routes can still direct visitors to the releases page.
  }
  return [];
}
