import { createDeviceAuth, type DeviceAuth } from "@asc/auth";
import { getDatabase } from "./database";

let deviceAuth: DeviceAuth | undefined;
export function getDeviceAuth(): DeviceAuth {
  if (!deviceAuth) {
    deviceAuth = createDeviceAuth(
      (sql, values) => getDatabase().query(sql, values),
      process.env.EXTENSION_ACCESS_SECRET ?? "",
    );
  }
  return deviceAuth;
}
