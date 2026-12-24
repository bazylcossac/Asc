import { Hono } from "hono";
import { getDatabase } from "../lib/database";

const CACHE = 15 * 60 * 1000;

export function createSettingsRouter(
  readMaintenanceMode: () => Promise<boolean | null>,
  now: () => number = Date.now,
) {
  let cache: { value: boolean; checkedAt: number } | undefined;

  return new Hono().get("/maintenance", async (c) => {
    if (cache && now() - cache.checkedAt < CACHE) {
      return c.json({ maintenanceMode: cache.value });
    }

    const maintenanceMode = (await readMaintenanceMode()) ?? true;
    cache = { value: maintenanceMode, checkedAt: now() };
    return c.json({ maintenanceMode });
  });
}

export default createSettingsRouter(async () => {
  const { rows } = await getDatabase().query(
    'SELECT maintenance_mode FROM "settings" LIMIT 1',
  );
  return rows[0]?.maintenance_mode ?? null;
});
