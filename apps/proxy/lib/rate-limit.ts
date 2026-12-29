import type { Context, MiddlewareHandler } from "hono";

const MAX_KEYS = 10_000;

/**
 * Counts requests in windows of a fixed length. The counts live in the memory of one server, so
 * several copies allow more in total. That is enough against a loop or a broken client. Against
 * an attack from many addresses, use the firewall of the host.
 */
export function createCounter(limit: number, windowMs: number, now = Date.now) {
  const windows = new Map<string, { count: number; end: number }>();
  /** The seconds to wait, or zero when the request may go on. */
  return (key: string): number => {
    const time = now();
    let window = windows.get(key);
    if (!window || window.end <= time) {
      if (windows.size >= MAX_KEYS) {
        for (const [other, { end }] of windows) if (end <= time) windows.delete(other);
        // The oldest go first. Forgetting one only starts its count again.
        for (const other of windows.keys()) {
          if (windows.size < MAX_KEYS) break;
          windows.delete(other);
        }
      }
      windows.delete(key);
      window = { count: 0, end: time + windowMs };
      windows.set(key, window);
    }
    window.count++;
    return window.count > limit ? Math.ceil((window.end - time) / 1000) : 0;
  };
}

/** One home or company has a whole IPv6 network of 64 bits, so it counts as one address. */
function network(address: string): string {
  if (!address.includes(":") || address.includes(".")) return address;
  const [head = "", tail] = address.split("::");
  const start = head.split(":").filter(Boolean);
  const end = tail?.split(":").filter(Boolean) ?? [];
  const groups = [...start, ...Array(Math.max(0, 8 - start.length - end.length)).fill("0"), ...end];
  return groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(":");
}

type Server = { requestIP?: (request: Request) => { address: string } | null };

/** Only Vercel replaces this header. Anywhere else the caller could write any address in it. */
export function addressOf(c: Context): string {
  const forwarded = process.env.VERCEL
    ? c.req.header("x-real-ip") ?? c.req.header("x-forwarded-for")?.split(",")[0]?.trim()
    : undefined;
  const direct = (c.env as Server | undefined)?.requestIP?.(c.req.raw)?.address;
  return network(forwarded ?? direct ?? "unknown");
}

export function tooMany(c: Context, seconds: number) {
  c.header("Retry-After", String(seconds));
  c.header("Cache-Control", "no-store");
  return c.json({ error: "Too many requests. Please try again soon." }, 429);
}

export function limitAddress(limit: number, windowMs = 60_000): MiddlewareHandler {
  const count = createCounter(limit, windowMs);
  return async (c, next) => {
    const seconds = c.req.method === "OPTIONS" ? 0 : count(addressOf(c));
    if (seconds) return tooMany(c, seconds);
    await next();
  };
}
