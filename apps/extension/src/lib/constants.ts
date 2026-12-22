import { parseWebOrigin } from "@asc/contracts";
export const BASE_URL = parseWebOrigin(
  import.meta.env.VITE_PROXY_BASE_URL || "http://localhost:3002",
  true,
);
