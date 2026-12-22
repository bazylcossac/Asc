import "server-only";
import { betterAuth } from "better-auth";
import { createAuthDatabase } from "@asc/auth/database";
import { authConfiguration } from "./auth-config";

export const authDatabase = createAuthDatabase();

export const auth = betterAuth({
  ...authConfiguration(process.env),
  database: authDatabase,
});
