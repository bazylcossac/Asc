import { desktopDownload } from "@/utils/desktop-download";

export async function GET(request: Request) {
  const file = new URL(request.url).searchParams.get("file");
  const location = file && await desktopDownload(file);
  if (!location) return new Response(null, { status: 404 });
  return new Response(null, {
    status: 307,
    headers: { Location: location, "Cache-Control": "no-store" },
  });
}
