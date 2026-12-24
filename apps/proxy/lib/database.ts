import { createAuthDatabase } from "@asc/auth/database";

let database: ReturnType<typeof createAuthDatabase> | undefined;
/** One connection pool for all routes. */
export const getDatabase = () => (database ??= createAuthDatabase());
