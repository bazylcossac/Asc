import { connection } from "next/server";
import { extensionDownload } from "@/utils/extension-download";

/** One address for the newest extension, so the dashboard never links to a missing file. */
export async function GET() {
  await connection();
  return new Response(null, {
    status: 307,
    headers: { Location: await extensionDownload(), "Cache-Control": "no-store" },
  });
}
