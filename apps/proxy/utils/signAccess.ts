import jwt from "jsonwebtoken";
import { EXT_ACCESS_SECRET, SETUP_TTL_SEC } from "../constants";

export const signAccess = (userId: string, sessionId: string) => {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + SETUP_TTL_SEC;
  const token = jwt.sign(
    { sub: userId, aud: "ext", sid: sessionId },
    EXT_ACCESS_SECRET,
    { algorithm: "HS256", expiresIn: SETUP_TTL_SEC },
  );
  return { token, exp };
};
