import { Pool } from "pg";

export function createAuthDatabase(
  connectionString: string | undefined = process.env.DATABASE_URL,
): Pool {
  if (!connectionString) throw new Error("DATABASE_URL is required");
  const url = new URL(connectionString);
  if (!["postgres:", "postgresql:"].includes(url.protocol))
    throw new Error("Invalid database protocol");
  if (url.searchParams.has("host"))
    throw new Error("Database host must be specified in the URL authority");
  // pg connection-string SSL parameters can override the explicit SSL configuration.
  for (const key of [
    "ssl",
    "sslmode",
    "sslcert",
    "sslkey",
    "sslrootcert",
    "sslnegotiation",
  ])
    url.searchParams.delete(key);
  const local =
    process.env.NODE_ENV !== "production" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
    process.env.DATABASE_SSL_MODE === "disable";
  return new Pool({
    connectionString: url.href,
    connectionTimeoutMillis: 5000,
    max: 5,
    ssl: local
      ? false
      : {
          rejectUnauthorized: true,
          ...(process.env.DATABASE_CA_CERT
            ? { ca: process.env.DATABASE_CA_CERT }
            : {}),
        },
  });
}
