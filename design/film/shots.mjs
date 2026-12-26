import fs from "node:fs"; import { dir, launch, serve } from "./lib.mjs"; import { DOCS } from "./docs.js";
const site = await serve(), browser = await launch(); fs.mkdirSync(dir + "/shots", { recursive: true });
await Promise.all([...Object.keys(DOCS), "page"].map(async (id) => {
  const page = await browser.newPage({ viewport: id === "page" ? { width: 860, height: 800 } : { width: 900, height: 700 }, deviceScaleFactor: 1.6 });
  await page.goto(id === "page" ? site.url + "/page.html" : `${site.url}/shot.html?id=${id}`); await page.waitForFunction(() => document.title === "ready"); await page.waitForTimeout(200);
  await (id === "page" ? page : page.locator("#d")).screenshot({ path: `${dir}/shots/${id}.png` });
}));
await browser.close(); site.close();
