import { connection } from "next/server";
import { nodeDownload } from "@/utils/node-download";

/** Starts the download of the Node.js installer, so nobody has to choose from a list of files. */
export async function GET(request: Request) {
  await connection();
  const system = new URL(request.url).searchParams.get("system");
  return new Response(null, {
    status: 307,
    headers: { Location: await nodeDownload(system), "Cache-Control": "no-store" },
  });
}
