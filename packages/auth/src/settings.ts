import type { AccountSettings } from "@asc/contracts";
import type { SqlQuery } from "./index.ts";

/** Server-only service. userId must come from an authoritative session. */
export function createAccountSettings(query: SqlQuery) {
  return {
    async read(userId: string): Promise<AccountSettings> {
      const { rows } = await query(
        'SELECT "values" FROM "accountSettings" WHERE "userId" = $1',
        [userId],
      );
      return (rows[0]?.values ?? {}) as AccountSettings;
    },
    /** Replaces only the given settings, so two devices can change different ones at once. */
    async save(
      userId: string,
      change: AccountSettings,
    ): Promise<AccountSettings> {
      const { rows } = await query(
        `INSERT INTO "accountSettings" ("userId", "values", "updatedAt")
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT ("userId") DO UPDATE SET
           "values" = "accountSettings"."values" || EXCLUDED."values", "updatedAt" = NOW()
         RETURNING "values"`,
        [userId, JSON.stringify(change)],
      );
      return rows[0]!.values as AccountSettings;
    },
  };
}
export type AccountSettingsStore = ReturnType<typeof createAccountSettings>;
