import type { SqlQuery } from "./index.ts";

/**
 * Deletes the account with its sessions, devices and settings. Server-only: userId must come
 * from an authoritative web session.
 */
export async function deleteAccount(
  query: SqlQuery,
  userId: string,
): Promise<boolean> {
  // One statement, so an error leaves the whole account. The database refuses to delete an
  // account that still has apps or extensions. The other tables follow the account.
  const { rows } = await query(
    `WITH archive AS (DELETE FROM "User" WHERE id = $1),
     extensions AS (DELETE FROM "extensionSession" WHERE "userId" = $1),
     devices AS (DELETE FROM "device" WHERE "userId" = $1)
     DELETE FROM "user" WHERE id = $1 RETURNING id`,
    [userId],
  );
  return rows.length > 0;
}
