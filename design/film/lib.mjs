import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
export const dir = path.dirname(fileURLToPath(import.meta.url));
const types = { ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".html": "text/html", ".webp": "image/webp", ".png": "image/png", ".woff2": "font/woff2" };
export async function serve() {
  const server = http.createServer((request, reply) => {
    const { pathname } = new URL(request.url, "http://x");
    try {
      const file = decodeURIComponent(pathname);
      let body = fs.readFileSync(file.startsWith("/ui/") ? path.join(dir, "../../apps/desktop", file) : path.join(dir, file));
      if (pathname === "/ui/index.html") body = body.toString().replace('<script src="startup.js">', '<script src="../clock.js"></script><script src="../mock.js"></script><script src="startup.js">');
      reply.writeHead(200, { "content-type": types[path.extname(pathname)] || "text/plain", "cache-control": "max-age=600" }); reply.end(body);
    } catch { reply.writeHead(404); reply.end(); }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}
export const launch = () => chromium.launch({ executablePath: `${process.env.LOCALAPPDATA}/ms-playwright/chromium-1254/${fs.existsSync(`${process.env.LOCALAPPDATA}/ms-playwright/chromium-1254/chrome-win64`) ? "chrome-win64" : "chrome-win"}/chrome.exe`, args: ["--headless=new", "--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist", "--disable-gpu-vsync", "--disable-frame-rate-limit", "--force-color-profile=srgb", "--font-render-hinting=none", "--disable-lcd-text", "--disable-background-timer-throttling", "--disable-renderer-backgrounding"] });
