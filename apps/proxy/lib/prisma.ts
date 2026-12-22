import { PrismaPg } from "@prisma/adapter-pg";
import { createAuthDatabase } from "@asc/auth/database";
import { PrismaClient } from "../generated/prisma/client.ts";

let prisma: PrismaClient | undefined;
export function getPrisma() {
  return (prisma ??= new PrismaClient({
    adapter: new PrismaPg(createAuthDatabase()),
  }));
}
