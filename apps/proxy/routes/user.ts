import { Hono } from "hono";
import { prisma } from "../lib/prisma";
import { randomBytes, randomUUID } from "crypto";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import type { SetupConnectionResponse } from "@asc/contracts";
import {
  SETUP_TTL_SEC,
  SETUP_JWT_SECRET,
  EXT_ACCESS_SECRET,
} from "../constants";

const userRouter = new Hono();

userRouter.get("/isDeviceConnected", async (c) => {
  const userId = c.req.query("userId");
  const deviceId = c.req.query("deviceId");

  if (!userId || !deviceId) {
    return c.json({ error: "userId and deviceId is required" }, 400);
  }

  const session = await prisma.extensionSession.findFirst({
    where: { userId, deviceId, connected: true },
    select: { id: true },
  });

  return c.json({ connected: !!session });
});

userRouter.post("/markDeviceAsConnected", async (c) => {
  const body = await c.req.json();
  const userId = body.userId;
  const deviceId = body.deviceId;

  if (!userId || !deviceId) {
    return c.json({ error: "userId and deviceId is required" }, 400);
  }

  const existingSession = await prisma.extensionSession.findUnique({
    where: { userId_deviceId: { userId, deviceId } },
  });

  if (!existingSession) {
    return c.json({ error: "No session found for user/device" }, 404);
  }

  const session = await prisma.extensionSession.update({
    where: { userId_deviceId: { userId, deviceId } },
    data: { connected: true },
  });

  if (!session.connected) {
    return c.json({ error: "Could not mark user device as connected" }, 500);
  }

  return c.json({ success: true }, 200);
});

userRouter.post("/generateSetupToken", async (c) => {
  const { userId } = await c.req.json<{ userId: string }>();

  if (!userId) {
    return c.json({ error: "userId is required" }, 400);
  }

  const jti = randomUUID();
  const now = Math.floor(Date.now() / 1000);
  const exp = now + SETUP_TTL_SEC;

  const setupToken = jwt.sign(
    { sub: userId, jti, iat: now, exp },
    SETUP_JWT_SECRET,
    { algorithm: "HS256" },
  );

  return c.json({ setupToken }, 200);
});

userRouter.post("/setupConnection", async (c) => {
  // return c.json(
  //   {
  //     message:
  //       "This endpoint has been deprecated. Please use /createExtensionSession instead.",
  //   },
  //   500,
  // );
  const body = await c.req.json();
  const setupToken = body.setupToken;
  const deviceId = body.deviceId;

  if (!setupToken) {
    return c.json({ error: "setupToken is required" }, 400);
  }

  let payload: jwt.JwtPayload | string;

  try {
    payload = jwt.verify(setupToken, SETUP_JWT_SECRET, { algorithms: ["HS256"] });
  } catch {
    return c.json({ error: "Invalid or expired setup token" }, 401);
  }

  if (typeof payload === "string" || typeof payload.sub !== "string") {
    return c.json({ error: "Invalid setup token subject" }, 400);
  }
  const userId = payload.sub;

  const deviceIdStr =
    typeof deviceId === "string" ? deviceId : deviceId?.deviceId;

  if (typeof deviceIdStr !== "string" || !deviceIdStr.trim()) {
    return c.json({ error: "deviceId is required" }, 400);
  }

  const refreshPlain = randomBytes(32).toString("base64url");
  const refreshToken = await bcrypt.hash(refreshPlain, 10);

  const session = await prisma.extensionSession.upsert({
    where: { userId_deviceId: { userId, deviceId: deviceIdStr } },
    update: { refreshToken, connected: true },
    create: {
      userId,
      refreshToken: refreshToken,
      deviceId: deviceIdStr,
      connected: true,
    },
  });

  const exp = Math.floor(Date.now() / 1000) + SETUP_TTL_SEC;

  const accessToken = jwt.sign(
    { sub: userId, aud: "ext", sid: session.id },
    EXT_ACCESS_SECRET,
    {
      algorithm: "HS256",
      expiresIn: SETUP_TTL_SEC,
    },
  );

  return c.json(
    {
      accessToken,
      expireIn: exp,
      refreshToken: refreshPlain,
      sessionId: session.id,
    } satisfies SetupConnectionResponse,
    200,
  );
});

export default userRouter;
