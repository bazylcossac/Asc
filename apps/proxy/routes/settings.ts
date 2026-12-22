import { Hono } from "hono";
import { getPrisma } from "../lib/prisma";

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
  const maintenance = await getPrisma().settings.findFirst({
    select: { maintenance_mode: true },
  });
  return maintenance?.maintenance_mode ?? null;
});
