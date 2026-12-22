import { expect, test } from "bun:test";
import { createAuthDatabase } from "@asc/auth/database";
import { Client } from "pg";

test("TLS verification cannot be disabled through a PostgreSQL URL", async () => {
  const pool = createAuthDatabase(
    "postgresql://user:password@db.example/asc?ssl=no-verify&sslmode=no-verify&sslcert=x&sslkey=y&sslrootcert=z",
  );
  try {
    expect(pool.options.ssl).toMatchObject({ rejectUnauthorized: true });
    expect(new Client(pool.options).ssl).toMatchObject({
      rejectUnauthorized: true,
    });
    const url = new URL(pool.options.connectionString!);
    for (const key of ["ssl", "sslmode", "sslcert", "sslkey", "sslrootcert"])
      expect(url.searchParams.has(key)).toBe(false);
  } finally {
    await pool.end();
  }
});

test("a URL query cannot redirect a loopback database exception to another host", () => {
  expect(() =>
    createAuthDatabase(
      "postgresql://user:password@localhost/asc?host=remote.example&ssl=0",
    ),
  ).toThrow("Database host");
});
