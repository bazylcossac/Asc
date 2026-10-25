/** Normalize IDs saved by both the old extension and current versions. */
export function normalizeDeviceId(value: unknown): string | undefined {
  if (typeof value === "string" && value) return value;
  if (typeof value === "object" && value !== null && "deviceId" in value) {
    return normalizeDeviceId(value.deviceId);
  }
  return undefined;
}
