import jwt from "jsonwebtoken";
import {
  hashProof,
  randomProof,
  parsePairingRequest,
  parsePairingExchange,
  isAllowedRedirect,
  isProof,
  isRecord,
} from "@asc/contracts";
import type { DeviceCredentials } from "@asc/contracts";
import { deleteAccount } from "./accounts.ts";

export type SqlQuery = (
  sql: string,
  values: unknown[],
) => Promise<{ rows: Record<string, unknown>[] }>;
const GRANT_TTL = 2 * 60_000;
const ACCESS_TTL = 10 * 60_000;
const SESSION_TTL = 30 * 24 * 60 * 60_000;
const ISSUER = "asc-device-session-v1";

export class AuthenticationError extends Error {
  constructor() {
    super("Authentication required");
  }
}

/** Called only after the website has authenticated and authorized the current session. */
export async function issuePairingGrant(
  query: SqlQuery,
  userId: string,
  input: unknown,
  allowedExtensionIds: readonly string[],
  now = Date.now(),
  sourceSessionId?: string,
): Promise<{ redirectUrl: string }> {
  const request = parsePairingRequest(input);
  if (
    !userId ||
    !request ||
    !isAllowedRedirect(request.redirectUri, allowedExtensionIds)
  )
    throw new AuthenticationError();
  const code = randomProof();
  const codeHash = await hashProof(code);
  const result = await query(
    `INSERT INTO "extensionPairingGrant"
    ("codeHash", "userId", "codeChallenge", "redirectUri", "expiresAt", "sourceSessionId")
    SELECT $1, $2, $3, $4, $5, $7 WHERE
      ($7::text IS NULL OR EXISTS (SELECT 1 FROM "session" WHERE id = $7 AND "userId" = $2 AND "expiresAt" > $6)) AND
      (SELECT COUNT(*) FROM "extensionPairingGrant" WHERE "userId" = $2 AND "expiresAt" > $6 AND "usedAt" IS NULL) < 5
    RETURNING "codeHash"`,
    [
      codeHash,
      userId,
      request.codeChallenge,
      request.redirectUri,
      new Date(now + GRANT_TTL),
      new Date(now),
      sourceSessionId ?? null,
    ],
  );
  if (!result.rows.length) throw new Error("Too many pending connections");
  const redirect = new URL(request.redirectUri);
  redirect.searchParams.set("code", code);
  redirect.searchParams.set("state", request.state);
  return { redirectUrl: redirect.href };
}

/**
 * Deletes what no longer protects or signs in anyone. A used refresh token only matters while the
 * session with the same generation is alive.
 */
export async function forgetExpired(query: SqlQuery, now = Date.now()) {
  const day = 24 * 60 * 60_000;
  await query(
    `WITH grants AS (DELETE FROM "extensionPairingGrant" WHERE "expiresAt" < $1),
     tokens AS (DELETE FROM "extensionUsedRefreshToken" h USING "extensionSession" s
       WHERE s.id = h."sessionId" AND (s.connected = false OR s."expiresAt" < $1
         OR s.generation IS DISTINCT FROM h.generation)),
     codes AS (DELETE FROM "verification" WHERE "expiresAt" < $1),
     limits AS (DELETE FROM "rateLimit" WHERE "lastRequest" < $2)
     DELETE FROM "session" WHERE "expiresAt" < $1`,
    [new Date(now - day), now - day],
  );
}

export function createDeviceAuth(
  query: SqlQuery,
  secret: string,
  now = Date.now,
) {
  if (new TextEncoder().encode(secret).length < 32)
    throw new Error("EXTENSION_ACCESS_SECRET must contain at least 32 bytes");

  function credentials(
    row: Record<string, unknown>,
    refreshToken: string,
  ): DeviceCredentials {
    const refreshExpiresAt = new Date(row.expiresAt as string | Date).getTime();
    const accessExpiresAt = Math.min(now() + ACCESS_TTL, refreshExpiresAt);
    return {
      accessToken: jwt.sign(
        {
          sub: String(row.userId),
          sid: String(row.id),
          generation: String(row.generation),
          iat: Math.floor(now() / 1000),
        },
        secret,
        {
          algorithm: "HS256",
          issuer: ISSUER,
          audience: "asc-extension",
          expiresIn: Math.floor((accessExpiresAt - now()) / 1000),
        },
      ),
      refreshToken,
      accessExpiresAt,
      refreshExpiresAt,
      sessionId: String(row.id),
      accountLabel: String(row.email),
    };
  }

  async function exchange(input: unknown): Promise<DeviceCredentials> {
    const request = parsePairingExchange(input);
    if (!request) throw new AuthenticationError();
    const timestamp = now();
    const refreshToken = randomProof();
    const result = await query(
      `WITH consumed_grant AS (
      UPDATE "extensionPairingGrant" SET "usedAt" = $1
      WHERE "codeHash" = $2 AND "codeChallenge" = $3 AND "redirectUri" = $4
        AND "usedAt" IS NULL AND "expiresAt" > $1
        AND ("sourceSessionId" IS NULL OR EXISTS
          (SELECT 1 FROM "session" WHERE id = "sourceSessionId" AND "expiresAt" > $1))
        RETURNING "userId"
    ), paired AS (
      INSERT INTO "extensionSession" (id, "userId", "deviceId", "refreshToken", connected, generation, "expiresAt", "createdAt", "updatedAt", label)
      SELECT $5, "userId", $6, $7, true, $8, $9, $1, $1, $10 FROM consumed_grant
      ON CONFLICT ("userId", "deviceId") DO UPDATE SET
        "refreshToken" = EXCLUDED."refreshToken", connected = true, generation = EXCLUDED.generation,
        "expiresAt" = EXCLUDED."expiresAt", "updatedAt" = EXCLUDED."updatedAt", "revokedAt" = NULL
      RETURNING *
    ) SELECT paired.*, "user".email FROM paired JOIN "user" ON "user".id = paired."userId"`,
      [
        new Date(timestamp),
        await hashProof(request.code),
        await hashProof(request.codeVerifier),
        request.redirectUri,
        crypto.randomUUID(),
        request.deviceId,
        await hashProof(refreshToken),
        crypto.randomUUID(),
        new Date(timestamp + SESSION_TTL),
        request.deviceLabel?.trim() ?? "Asc extension",
      ],
    );
    if (!result.rows[0]) throw new AuthenticationError();
    // A new connection is rare, so it is a good moment. It must not fail because of old records.
    await forgetExpired(query, timestamp).catch(() => undefined);
    return credentials(result.rows[0], refreshToken);
  }

  async function authenticate(token: string): Promise<{
    id: string;
    userId: string;
    accountLabel: string;
    generation: string;
  }> {
    let payload: jwt.JwtPayload | string;
    try {
      payload = jwt.verify(token, secret, {
        algorithms: ["HS256"],
        issuer: ISSUER,
        audience: "asc-extension",
        clockTimestamp: Math.floor(now() / 1000),
      });
    } catch {
      throw new AuthenticationError();
    }
    if (
      typeof payload === "string" ||
      typeof payload.sub !== "string" ||
      typeof payload.sid !== "string" ||
      typeof payload.generation !== "string"
    )
      throw new AuthenticationError();
    const result = await query(
      `WITH active AS (SELECT s.id, s."userId", s.generation, s."lastSeenAt", u.email FROM "extensionSession" s
      JOIN "user" u ON u.id = s."userId" WHERE s.id = $1 AND s."userId" = $2 AND s.generation = $3
      AND s.connected = true AND s."expiresAt" > $4),
      seen AS (UPDATE "extensionSession" SET "lastSeenAt" = $4 WHERE id IN
        (SELECT id FROM active WHERE "lastSeenAt" IS NULL OR "lastSeenAt" < $4::timestamp - INTERVAL '5 minutes'))
      SELECT id, "userId", generation, email FROM active`,
      [payload.sid, payload.sub, payload.generation, new Date(now())],
    );
    const row = result.rows[0];
    if (!row) throw new AuthenticationError();
    return {
      id: String(row.id),
      userId: String(row.userId),
      accountLabel: String(row.email),
      generation: String(row.generation),
    };
  }

  async function refresh(input: unknown): Promise<DeviceCredentials> {
    if (
      !isRecord(input) ||
      Object.keys(input).length !== 1 ||
      !isProof(input.refreshToken)
    )
      throw new AuthenticationError();
    const hash = await hashProof(input.refreshToken);
    const refreshToken = randomProof();
    const result = await query(
      `WITH rotated AS (
      UPDATE "extensionSession" SET "refreshToken" = $1, "updatedAt" = $2
      WHERE "refreshToken" = $3 AND connected = true AND "expiresAt" > $2 RETURNING *
    ), history AS (
      INSERT INTO "extensionUsedRefreshToken" (hash, "sessionId", generation) SELECT $3, id, generation FROM rotated RETURNING hash
    ) SELECT rotated.*, "user".email FROM rotated JOIN "user" ON "user".id = rotated."userId"`,
      [await hashProof(refreshToken), new Date(now()), hash],
    );
    if (!result.rows[0]) {
      // A previously consumed credential is evidence of reuse. Revoke the family.
      await query(
        `UPDATE "extensionSession" s SET connected = false, "revokedAt" = $2, "updatedAt" = $2 WHERE EXISTS
        (SELECT 1 FROM "extensionUsedRefreshToken" h WHERE h.hash = $1 AND h."sessionId" = s.id AND h.generation = s.generation)`,
        [hash, new Date(now())],
      );
      throw new AuthenticationError();
    }
    return credentials(result.rows[0], refreshToken);
  }

  async function revoke(token: string): Promise<void> {
    const session = await authenticate(token);
    await query(
      'UPDATE "extensionSession" SET connected = false, "revokedAt" = $4, "updatedAt" = $4 WHERE id = $1 AND "userId" = $2 AND generation = $3',
      [session.id, session.userId, session.generation, new Date(now())],
    );
  }

  /** Deletes the account that this session belongs to, so every device is signed out. */
  async function remove(token: string): Promise<void> {
    await deleteAccount(query, (await authenticate(token)).userId);
  }

  return { exchange, authenticate, refresh, revoke, remove };
}

export type DeviceAuth = ReturnType<typeof createDeviceAuth>;
