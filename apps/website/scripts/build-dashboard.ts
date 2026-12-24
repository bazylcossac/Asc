/**
 * The dashboard is the page of Asc Desktop with another way to reach the app.
 * This copies the page from apps/desktop/ui and adds what only the browser needs.
 */
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const source = join(root, "../desktop/ui");
const web = join(root, "features/Dashboard/web");
const assets = join(root, "public/dashboard-ui");

const changes: [string, string][] = [
  [`<html lang="en">`, `<html lang="en" class="web">`],
  [`<title>Asc Desktop</title>`, `<title>Asc</title>\n    <base href="/dashboard-ui/">\n    <meta name="asc-extension" content="{{extension}}">\n    <meta name="asc-extension-store" content="{{extension-store}}">\n    <link rel="icon" href="icons/meadow.png">`],
  [`<link rel="stylesheet" href="style.css">`, `<link rel="stylesheet" href="style.css">\n    <link rel="stylesheet" href="web.css">`],
  [`<script src="startup.js"></script>`, `<script src="web.js"></script>\n    <script src="startup.js"></script>`],
  [`<section data-panel="account" hidden>
          <h2>Account</h2>`, `<section data-panel="account" hidden>
          <h2>Account</h2>
          <div id="account" class="accounts"></div>`],
  [`<main class="workspace chat-only">`, `<main class="workspace chat-only">\n        <section id="bridge" class="bridge" aria-live="polite"></section>`],
];

let html = await readFile(join(source, "index.html"), "utf8");
for (const [from, to] of changes) {
  // A silent miss would publish a dashboard that cannot connect.
  if (html.split(from).length !== 2)
    throw new Error(`apps/desktop/ui/index.html must contain once: ${from}`);
  html = html.replace(from, () => to);
}

await rm(assets, { recursive: true, force: true });
await cp(source, assets, {
  recursive: true,
  // The region selection is a window of its own.
  filter: (path) => !/(index\.html|selection\.(html|js)|\.DS_Store)$/.test(path),
});
await cp(join(web, "web.css"), join(assets, "web.css"));
const bundle = await Bun.build({
  entrypoints: [join(web, "main.ts")],
  target: "browser",
  format: "iife",
  minify: true,
  // The page has the ID in a meta tag.
  define: { "process.env.NEXT_PUBLIC_ASC_EXTENSION_ID": '""' },
});
if (!bundle.success) throw new AggregateError(bundle.logs, "web.js failed");
await writeFile(join(assets, "web.js"), await bundle.outputs[0].text());
await mkdir(join(root, "generated"), { recursive: true });
await writeFile(
  join(root, "generated/dashboard.ts"),
  `// Made by scripts/build-dashboard.ts\nexport const html = ${JSON.stringify(html)};\n`,
);
