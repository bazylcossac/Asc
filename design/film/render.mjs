// node render.mjs still 100,200   or   node render.mjs film
import fs from "node:fs"; import { dir, launch, serve } from "./lib.mjs";
const [mode, list = ""] = process.argv.slice(2);
const site = await serve(), browser = await launch(), out = `${dir}/${mode}`;
const only = process.env.ONLY; // "from-until" draws just those frames of the film.
if (!only) fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
const total = 72 * 32, all = mode === "film";
const [from, until] = (only || `0-${total - 1}`).split("-").map(Number);
const wanted = all ? [...Array(total).keys()].filter((frame) => frame >= from && frame <= until) : list.split(",").map((part) => Math.round(Number(part) * 32)).sort((a, b) => a - b);
const workers = Math.min(Number(process.env.WORKERS) || 7, all ? 99 : 3, wanted.length), started = Date.now();
await Promise.all([...Array(workers).keys()].map(async (worker) => {
  const page = await browser.newPage({ viewport: { width: 1080, height: 1350 } });
  page.on("pageerror", (error) => console.log("ERROR", error.message)); page.on("console", (message) => { if (["error", "warning"].includes(message.type()) && !/GPU stall|Failed to load/.test(message.text())) console.log(message.text()); });
  await page.goto(site.url + "/film.html"); while (!await page.evaluate(() => !!window.FILM?.ready)) await new Promise((r) => setTimeout(r, 50)); await page.evaluate(() => FILM.ready);
  const cdp = await page.context().newCDPSession(page);
  const mine = wanted.slice(Math.floor(wanted.length * worker / workers), Math.floor(wanted.length * (worker + 1) / workers)), last = mine.at(-1), shots = new Set(mine);
  let at = 0;
  while (at <= last) {
    let stop = at; while (!shots.has(stop)) stop++;
    await page.evaluate(async ([from, to]) => { for (let i = from; i <= to; i++) await FILM.frame(i); }, [at, stop]);
    const shoot = () => cdp.send("Page.captureScreenshot", { format: all ? "jpeg" : "png", quality: all ? 97 : undefined, optimizeForSpeed: true }); // Chrome sometimes misses one, and the clock stands still, so it can be taken again.
    let data; for (let go = 0; !data; go++) try { ({ data } = await Promise.race([shoot(), new Promise((_, no) => setTimeout(no, 8000, new Error("no picture")))])); } catch (error) { console.log(worker, stop, error.message); if (go > 4) throw error; }
    fs.writeFileSync(`${out}/${String(stop).padStart(5, "0")}.${all ? "jpg" : "png"}`, Buffer.from(data, "base64"));
    at = stop + 1;
  }
  const errors = await page.evaluate(() => FILM.errors); if (errors.length && worker === workers - 1) console.log("FILM ERRORS", errors);
  if (worker === workers - 1) fs.writeFileSync(dir + "/sfx.json", JSON.stringify(await page.evaluate(() => FILM.sfx)));
}));
console.log(((Date.now() - started) / 1000).toFixed(1) + " s"); await browser.close(); site.close();
