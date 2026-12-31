import { desktopDownload } from "@/utils/desktop-download";

export async function GET(request: Request) {
  const file = new URL(request.url).searchParams.get("file");
  const download = file && await desktopDownload(file);
  if (!download) return new Response(null, { status: 404 });
  return new Response(null, {
    status: 307,
    headers: {
      Location: download.url,
      // Only the CDN keeps it, so many visitors at once ask GitHub once in five minutes.
      "Cache-Control": download.found ? "public, max-age=0, s-maxage=300" : "no-store",
    },
  });
}
