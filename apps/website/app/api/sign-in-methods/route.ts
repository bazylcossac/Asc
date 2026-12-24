import { connection } from "next/server";
import { signInMethods } from "@/utils/sign-in-methods";

/** Tells Asc Desktop which buttons to show. The answer depends on the running server, not the build. */
export async function GET() {
  await connection();
  return Response.json(signInMethods());
}
