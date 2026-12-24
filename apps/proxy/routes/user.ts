import { createDeviceRouter } from "./device";
import { createAccountSettings } from "@asc/auth/settings";
import { getDeviceAuth } from "../lib/device-auth";
import { getDatabase } from "../lib/database";

export default createDeviceRouter(
  getDeviceAuth,
  createAccountSettings((sql, values) => getDatabase().query(sql, values)),
);
