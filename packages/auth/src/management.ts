import type { SqlQuery } from "./index.ts";

export interface AccountSession {
  id: string;
  kind: "website" | "extension";
  label: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  current: boolean;
}

export function parseSessionTarget(
  input: unknown,
): { kind: AccountSession["kind"]; id: string } | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return;
  const value = input as Record<string, unknown>;
  if (
    Object.keys(value).length !== 2 ||
    !["website", "extension"].includes(String(value.kind)) ||
    typeof value.id !== "string" ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(value.id)
  )
    return;
  return value as { kind: AccountSession["kind"]; id: string };
}

/** Server-only service. userId must come from an authoritative web session. */
export function createSessionManagement(query: SqlQuery) {
  return {
    async list(userId: string, currentId: string): Promise<AccountSession[]> {
      const result = await query(
        `SELECT id, 'website' AS kind, COALESCE("userAgent", 'Web browser') AS label,
          "createdAt", "updatedAt" AS "lastSeenAt", "expiresAt"
         FROM "session" WHERE "userId" = $1 AND "expiresAt" > NOW()
         UNION ALL
         SELECT id, 'extension' AS kind, COALESCE(label, 'Asc extension') AS label,
          "createdAt", COALESCE("lastSeenAt", "updatedAt") AS "lastSeenAt", "expiresAt"
         FROM "extensionSession" WHERE "userId" = $1 AND connected = true AND "expiresAt" > NOW()
         ORDER BY "lastSeenAt" DESC LIMIT 200`,
        [userId],
      );
      return result.rows.map((row) => ({
        id: String(row.id),
        kind: row.kind as AccountSession["kind"],
        label: String(row.label).slice(0, 300),
        createdAt: new Date(row.createdAt as Date).toISOString(),
        lastSeenAt: new Date(row.lastSeenAt as Date).toISOString(),
        expiresAt: new Date(row.expiresAt as Date).toISOString(),
        current: row.kind === "website" && row.id === currentId,
      }));
    },
    async revoke(userId: string, input: unknown): Promise<boolean> {
      const target = parseSessionTarget(input);
      if (!target) return false;
      const result =
        target.kind === "website"
          ? await query(
              'DELETE FROM "session" WHERE id = $1 AND "userId" = $2 RETURNING id',
              [target.id, userId],
            )
          : await query(
              'UPDATE "extensionSession" SET connected = false, "revokedAt" = NOW(), "updatedAt" = NOW() WHERE id = $1 AND "userId" = $2 RETURNING id',
              [target.id, userId],
            );
      return result.rows.length > 0;
    },
    async revokeOthers(userId: string, currentId: string): Promise<void> {
      // One statement: no partial success if any part of revocation fails.
      await query(
        `WITH web AS (DELETE FROM "session" WHERE "userId" = $1 AND id <> $2 RETURNING id),
         grants AS (DELETE FROM "extensionPairingGrant" WHERE "userId" = $1 RETURNING "codeHash")
         UPDATE "extensionSession" SET connected = false, "revokedAt" = NOW(), "updatedAt" = NOW()
         WHERE "userId" = $1`,
        [userId, currentId],
      );
    },
  };
}
