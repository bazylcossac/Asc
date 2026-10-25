import { Hono } from "hono";
import { prisma } from "../lib/prisma";

const settingsRouter = new Hono();

const CACHE = 15 * 60 * 1000;
const lastCheck = 0;
const cachedMaintenanceMode = false;

settingsRouter.get("/maintenance", async (c) => {
  const now = Date.now();

  if (cachedMaintenanceMode !== null && now - lastCheck < CACHE) {
    return c.json({ maintenanceMode: cachedMaintenanceMode });
  }

  const maintenance = await prisma.settings.findFirst({
    select: {
      maintenance_mode: true,
    },
  });
  return c.json({ maintenanceMode: maintenance?.maintenance_mode || true });
});

export default settingsRouter;
  
