import { expect, test } from "bun:test";
import { createAuthDatabase, databaseUrl } from "@asc/auth/database";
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

test("the address that Neon adds in Vercel wins over DATABASE_URL", () => {
  const { ASC_DATABASE_DATABASE_URL: neon, DATABASE_URL: local } = process.env;
  try {
    process.env.DATABASE_URL = "postgresql://local/asc";
    delete process.env.ASC_DATABASE_DATABASE_URL;
    expect(databaseUrl()).toBe("postgresql://local/asc");
    process.env.ASC_DATABASE_DATABASE_URL = "postgresql://neon/asc";
    expect(databaseUrl()).toBe("postgresql://neon/asc");
  } finally {
    for (const [name, value] of Object.entries({ ASC_DATABASE_DATABASE_URL: neon, DATABASE_URL: local }))
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
  }
});
