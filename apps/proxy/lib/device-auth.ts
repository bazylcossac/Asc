import { createDeviceAuth, type DeviceAuth } from "@asc/auth";
import { createAuthDatabase } from "@asc/auth/database";

let deviceAuth: DeviceAuth | undefined;
export function getDeviceAuth(): DeviceAuth {
  if (!deviceAuth) {
    const database = createAuthDatabase();
    deviceAuth = createDeviceAuth(
      (sql, values) => database.query(sql, values),
      process.env.EXTENSION_ACCESS_SECRET ?? "",
    );
  }
  return deviceAuth;
}
