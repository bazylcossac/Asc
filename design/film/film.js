import { DOCS, CSS } from "./docs.js";
import { CASES } from "./cases.js";
import { startBackdrop } from "./ui/scenery.js";

const BEAT = 32000 / 60; // 112.5 beats a minute, so a beat is exactly 32 frames.
const PREROLL = 1500;
export const BEATS = 72;
const $ = (selector) => document.querySelector(selector);
const [stage, back, set, words, front] = ["#stage", "#back", "#set", "#words", "#front"].map($);
document.head.append(Object.assign(document.createElement("style"), { textContent: CSS }));
const FILM = window.FILM = { cases: CASES, shots: {}, sfx: [], errors: [] };

// ---------- Movement ----------
const clamp = (value) => Math.max(0, Math.min(1, value));
const ease = {
  out: (p) => 1 - (1 - p) ** 4, soft: (p) => 1 - (1 - p) ** 2.2, line: (p) => p, in: (p) => p ** 3,
  both: (p) => p < .5 ? 8 * p ** 4 : 1 - (-2 * p + 2) ** 4 / 2,
  pop: (p) => 1 + 2.2 * (p - 1) ** 3 + 1.2 * (p - 1) ** 2,
};
const cues = [], tracks = [], states = new Map();
const cue = (beat, run) => cues.push({ beat, run });
const span = (beat, length, run, curve = ease.line) => tracks.push({ beat, length, run, curve });
const sfx = (beat, name, more = {}) => FILM.sfx.push({ beat, name, ...more });
function look(item) {
  if (!states.has(item)) states.set(item, { x: 0, y: 0, s: 1, r: 0, rx: 0, ry: 0, o: 0, blur: 0, light: 1 });
  return states.get(item);
}
const put = (item, values) => { Object.assign(look(item), values); return item; };
/** Moves an element from wherever it is at that beat. */
function to(item, beat, length, values, curve = ease.out) {
  let from;
  span(beat, length, (p) => {
    const state = look(item);
    from ||= Object.fromEntries(Object.keys(values).map((key) => [key, state[key]]));
    for (const key in values) state[key] = from[key] + (values[key] - from[key]) * p;
  }, curve);
}
function show(item, beat, values = {}, length = 1.1, curve = ease.out) { cue(beat, () => put(item, values.from || {})); to(item, beat, length, { o: 1, ...values.to }, curve); }
function apply() {
  for (const [item, { x, y, s, r, rx, ry, o, blur, light }] of states) {
    item.style.visibility = o < .004 ? "hidden" : "visible";
    item.style.opacity = o;
    item.style.transform = `translate(${x}px, ${y}px)${rx || ry ? ` perspective(2200px) rotateX(${rx}deg) rotateY(${ry}deg)` : ""}${r ? ` rotate(${r}deg)` : ""} scale(${s})`;
    item.style.filter = blur > .05 || light !== 1 ? `blur(${blur}px) brightness(${light})` : "";
  }
}
function make(html, parent = set, values = {}) {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  const item = holder.firstElementChild;
  parent.append(item);
  return put(item, values);
}

// ---------- Words ----------
/** `text` marks the bright part with *stars*. Every word rises on its own. */
function caption(from, until, text, { y = 176, size = 88, accent = "#a9e8bb", gap = .1 } = {}) {
  const line = document.createElement("div");
  line.className = "line";
  line.style.cssText = `top:${y}px;font-size:${size}px;--accent:${accent}`;
  let hot = false;
  const parts = [];
  for (const [index, row] of text.split("\n").entries()) {
    if (index) line.append(document.createElement("br"));
    for (const word of row.split(" ")) {
      if (word.startsWith("*")) hot = true;
      const part = document.createElement("span");
      part.textContent = word.replaceAll("*", "");
      if (hot) part.className = "hot";
      if (word.endsWith("*")) hot = false;
      if (parts.length && line.lastChild.nodeName !== "BR") line.append(" ");
      line.append(part);
      parts.push(part);
    }
  }
  words.append(line);
  const wide = Math.max(...parts.map((part) => part.offsetLeft + part.offsetWidth)) - Math.min(...parts.map((part) => part.offsetLeft));
  if (wide > 996) line.style.fontSize = `${size * 996 / wide}px`;
  line.style.visibility = "hidden";
  span(from, until - from + .4, (_, beat) => {
    line.style.visibility = beat >= until + .36 ? "hidden" : "visible";
    const leave = ease.in(clamp((beat - until) / .36));
    parts.forEach((part, index) => {
      const p = ease.out(clamp((beat - from - index * gap) / 1.05));
      part.style.opacity = Math.min(1, p * 1.5) * (1 - leave);
      part.style.transform = `translateY(${(1 - p) * size * .62 - leave * 40}px)`;
      part.style.filter = p < .98 || leave ? `blur(${(1 - p) * 13 + leave * 9}px)` : "";
    });
  });
}
function badge(from, until, label, image, y = 74) {
  const item = make(`<div class="badge"><img src="${image}" alt="">${label}</div>`, front);
  put(item, { x: (1080 - item.offsetWidth) / 2, y: y - 24 });
  to(item, from, .9, { o: 1, y });
  to(item, until, .36, { o: 0, y: y - 30 }, ease.in);
}

// ---------- Background ----------
const COLORS = { meadow: "#a9e8bb", fireflies: "#cdeb8b", sunset: "#ffb27a", aurora: "#cbb5ff", canyon: "#ffcf6b", glacier: "#b0d8ff", sakura: "#ffb1e0", coast: "#86eedb" };
let behind;
function scene(beat, name, length = 1.2) {
  let item, old;
  cue(beat, () => {
    old = behind;
    item = document.createElement("div");
    item.className = "bg";
    item.dataset.theme = name;
    item.innerHTML = '<div class="land"></div>';
    back.append(item);
    behind = { item, stop: startBackdrop(item.firstChild, { folder: "ui/scenes/", name, moving: true }) };
  });
  span(beat, length, (p) => { if (item) item.style.opacity = p; if (p === 1 && old) { old.stop(); old.item.remove(); old = null; } }, ease.soft);
}

// ---------- Hands ----------
const cursor = make('<div id="cursor"><svg viewBox="0 0 32 32"><path d="M5 3v23l6-5.4 3.6 8.4 4.4-1.9-3.6-8.2H24Z" fill="#fff" stroke="#111" stroke-width="1.8" stroke-linejoin="round"/></svg></div>', front);
const pulse = make('<div id="pulse"></div>', front);
const flash = make('<div id="flash"></div>', front);
function go(beat, length, target) {
  let start;
  span(beat, length, (p) => {
    const state = look(cursor);
    start ||= [state.x, state.y];
    const [x, y] = target();
    // A hand moves in a slight arc.
    const bow = Math.sin(p * Math.PI) * Math.hypot(x - 9 - start[0], y - 6 - start[1]) * .06;
    Object.assign(state, { x: start[0] + (x - 9 - start[0]) * p + bow, y: start[1] + (y - 6 - start[1]) * p - bow });
  }, ease.both);
}
function tap(beat, run) {
  sfx(beat, "tap");
  to(cursor, beat - .12, .12, { s: .84 }, ease.soft);
  to(cursor, beat, .35, { s: 1 }, ease.pop);
  cue(beat, () => { const { x, y } = look(cursor); put(pulse, { x: x + 9, y: y + 6, s: .25, o: .9 }); run?.(); });
  to(pulse, beat, .75, { s: 1.05, o: 0 });
}
const appear = (beat, x, y) => { cue(beat, () => put(cursor, { x, y, s: 1 })); to(cursor, beat, .4, { o: 1 }); };
const vanish = (beat) => to(cursor, beat, .4, { o: 0 });
const boxOf = (frame, item) => {
  const outer = frame.getBoundingClientRect(), scale = outer.width / frame.offsetWidth, box = item.getBoundingClientRect();
  return { x: outer.left + box.left * scale, y: outer.top + box.top * scale, w: box.width * scale, h: box.height * scale };
};
const inside = (frame, selector) => typeof selector === "function" ? selector(frame.contentWindow) : frame.contentDocument.querySelector(selector);
const spot = (frame, selector, across = .5, down = .5) => () => {
  const item = inside(frame, selector);
  if (!item) return [look(cursor).x + 9, look(cursor).y + 6];
  const { x, y, w, h } = boxOf(frame, item);
  return [x + w * across, y + h * down];
};
const press = (frame, selector) => () => { const item = inside(frame, selector); if (!item) throw new Error(`Nothing at ${selector}`); item.click(); };
function type(beat, length, frame, text) {
  let written = 0;
  for (let index = 0; index < text.length; index += 2) sfx(beat + length * index / text.length, "type");
  span(beat, length, (p) => {
    const count = Math.ceil(p * text.length);
    if (count === written) return;
    written = count;
    const field = frame.contentDocument.querySelector("#prompt");
    field.value = text.slice(0, count);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

// ---------- Things ----------
const frames = [];
function chat(name) {
  const frame = make(`<iframe width="468" height="640" src="ui/index.html?label=overlay&case=${name}"></iframe>`);
  frames.push(frame);
  return frame;
}
const says = (frame) => frame.contentWindow.film;
const time = (beats) => beats * BEAT;
const paper = (id, more = "") => {
  const { title, size: [w, h], html, dark } = DOCS[id];
  return `<div class="window ${dark ? "dark" : ""} ${id === "trains" ? "board" : ""}" style="width:${w}px" ${more}><div class="bar"><i></i><i></i><i></i><b>${title}</b></div><div class="doc" style="width:${w}px;height:${h}px">${html}</div></div>`;
};

// ================= 1. Stuck on something? =================
scene(-3, "fireflies", .1);
{
  const lime = COLORS.fireflies;
  caption(-.75, 6.9, "Stuck on", { y: 104, size: 134, accent: lime, gap: .06 });
  caption(-.6, 1.62, "something?", { y: 244, size: 134, accent: lime });
  const items = [["formula", "calc", 118, 470, .98, -4], ["error", "code", 196, 560, 1.06, 5], ["chart", "market", 96, 590, 1.1, -3], ["timetable", "trains", 200, 520, 1.12, 4], ["homework", "circuit", 150, 600, 1.12, -2]];
  const texts = ["a *formula?*", "an *error?*", "a *chart?*", "a *timetable?*", "*homework?*"];
  // First they wait in the dark.
  const waits = [[-70, 560, .5, -9], [560, 500, .55, 7], [330, 800, .52, -3], [-60, 960, .5, 6], [640, 900, .5, -8]];
  items.forEach(([, id, x, y, s, r], index) => {
    const item = make(paper(id));
    const [wx, wy, ws, wr] = waits[index], beat = 2 + index;
    put(item, { x: wx, y: wy + 50, s: ws, r: wr, blur: 9, light: .34 });
    to(item, -1.4 + index * .12, 3, { o: .9, y: wy }, ease.soft);
    cue(beat - .1, () => { item.style.zIndex = index + 1; });
    to(item, beat - .1, .85, { x, y, s, r, blur: 0, light: 1, o: 1 }, ease.out);
    if (index < 4) to(item, beat + .95, 1, { light: .55, y: y - 26 - index * 4, s: s * .95 }, ease.soft);
    caption(beat - .1, beat + (index < 4 ? .72 : .95), texts[index], { y: 244, size: 134, accent: lime });
    sfx(beat - .1, "swipe", { pan: index % 2 ? .4 : -.4 });
    // Everything falls into the key.
    to(item, 6.95 + index * .03, .95, { x: 540, y: 760, s: .02, r: r * 5, blur: 7, o: 0 }, ease.in);
  });
  sfx(6.4, "rise", { length: 1.5 });
}

// ================= 2. Hold the key =================
scene(7.4, "meadow");
{
  caption(8, 11.6, "Hold *⌘* or *Ctrl*", { y: 200, size: 118 });
  const note = make('<div class="note">for a second, in any app</div>', set, { y: 346 });
  show(note, 8.6, { from: { y: 366 }, to: { y: 346 } }); to(note, 11.6, .36, { o: 0 }, ease.in);
  [["⌘", "command", 92], ["Ctrl", "control", 568]].forEach(([sign, name, x], index) => {
    const ring = make(`<svg class="ring" viewBox="0 0 420 420"><rect x="10" y="10" width="400" height="400" rx="98"/><rect x="10" y="10" width="400" height="400" rx="98" pathLength="1" stroke-dasharray="0 2"/></svg>`);
    const key = make(`<div class="key"><b>${sign}</b><span>${name}</span></div>`);
    if (index) key.querySelector("b").style.fontSize = "92px";
    const beat = 7.75 + index * .14;
    put(ring, { x: x + 40, y: 660, s: .85 }); to(ring, beat, 1, { o: 1, x, y: 600, s: 1 });
    put(key, { x: x + 100, y: 790, s: .7, r: index ? 8 : -8 }); to(key, beat, 1.1, { o: 1, x: x + 45, y: 638, s: 1, r: 0 }, ease.pop);
    span(9, .22, (p) => { key.style.boxShadow = `inset 0 3px 1px #ffffff2b, inset 0 -3px 0 #00000055, 0 ${26 - 20 * p}px 0 #0c1411, 0 ${60 - 30 * p}px ${80 - 30 * p}px #000b`; }, ease.soft);
    to(key, 9, .22, { y: 658 }, ease.soft);
    span(9.05, 2.4, (p) => { const part = ring.lastElementChild; part.style.strokeDasharray = `${p} 2`; part.style.opacity = p ? 1 : 0; });
    to(ring, 11.5, .7, { s: 1.5, x: x - 105, y: 495, o: 0 }); to(key, 11.5, .55, { s: 1.25, x: x + 4, y: 600, o: 0, blur: 12 }, ease.soft);
  });
  sfx(8.9, "key"); sfx(9.05, "hold", { length: 2.4 }); sfx(11.5, "shutter");
}
cue(11.5, () => put(flash, { o: .5 })); to(flash, 11.5, .6, { o: 0 });

// ================= 3. Select, ask, understand =================
const calc = chat("calc");
{
  badge(11.9, 39.4, "Asc Desktop", "ui/icons/meadow.png");
  caption(12, 16.6, "Select *anything.*");
  const doc = make(paper("calc"), set, { x: 110, y: 420, s: .94 });
  to(doc, 11.6, 1, { o: 1, x: 60, y: 330, s: 1.116 });
  const region = make('<div id="region"></div>');
  const from = [84, 578], end = [1000, 1000];
  appear(12.1, 760, 1160); go(12.2, .85, () => from);
  span(12, .5, (p) => { $("#shade").style.opacity = p * .42; });
  cue(13.1, () => { put(region, { x: from[0], y: from[1], o: 1 }); $("#shade").style.opacity = 0; });
  go(13.1, 1.35, () => end);
  span(13.1, 1.35, (p) => { region.style.width = `${Math.max(6, look(cursor).x + 9 - from[0])}px`; region.style.height = `${Math.max(6, look(cursor).y + 6 - from[1])}px`; });
  sfx(13.1, "drag", { length: 1.35 });
  to(region, 14.55, .35, { o: 0 }); cue(14.5, () => put(flash, { o: .3 })); to(flash, 14.5, .5, { o: 0 }); sfx(14.5, "snap");
  cue(14, () => says(calc).capture("graph"));
  calc.style.zIndex = 3; region.style.zIndex = 2; put(calc, { x: 330, y: 900, s: 1.36 }); to(calc, 14.7, .9, { o: 1, x: 372, y: 850, s: 1.5 }, ease.pop); sfx(14.7, "pop");
  go(15.3, 1, spot(calc, "#suggestions button", .5, .55));
  tap(16.5, press(calc, "#suggestions button"));
  // The camera comes closer.
  to(calc, 16.7, 1.4, { x: 27, y: 296, s: 2.19 }, ease.both);
  to(doc, 16.7, 1.2, { y: 250, s: 1.25, x: -10, blur: 14, light: .3, o: 0 }, ease.both);
  go(16.9, 1.2, () => [930, 1230]); vanish(18);
  caption(17, 23.6, "Get it *explained.*");
  cue(18, () => says(calc).say("It tells you **how fast something changes at one exact moment**, like the speedometer in a car.\n\n1. Draw a line through P and Q.\n2. Move Q closer to P. That is `h → 0`.\n3. The line becomes the tangent, and its slope is the answer.", time(3.4)));
  sfx(18, "write", { length: 3.4 });
  cue(21.7, () => says(calc).end()); sfx(21.8, "done");
}

// ================= 4. Quiz =================
{
  caption(24, 31.4, "Then let it *quiz you.*");
  type(23.9, .9, calc, "Quiz me on this");
  appear(24.2, 980, 1290); go(24.3, .8, spot(calc, "#send"));
  tap(25.2, press(calc, "#send"));
  cue(26, () => says(calc).ask({ header: "Quick check", question: "What is the slope of f(x) = x² at x = 3?", options: [{ label: "3" }, { label: "6" }, { label: "9" }] })); sfx(26, "ask");
  go(26.3, .9, spot(calc, ".choice:nth-child(2)", .4, .55));
  tap(27.5, press(calc, ".choice:nth-child(2)")); sfx(28, "right");
  cue(28.2, () => says(calc).say("**Correct!** The derivative of x² is `2x`, so at x = 3 the slope is 2 · 3 = **6**. Ready for a harder one?", time(1.9))); sfx(28.2, "write", { length: 1.9 });
  vanish(28.6); go(28, 1, () => [980, 1300]);
  cue(30.4, () => says(calc).end({ durationMs: 1800 }));
  to(calc, 31.35, .8, { x: 330, y: 560, s: .9, o: 0, blur: 10 }, ease.in);
}

// ================= 5. Many chats =================
scene(31.4, "aurora");
{
  caption(32, 39.3, "Many chats. *One screen.*", { accent: COLORS.aurora });
  const list = [
    ["market", "What does the crossing mean?", "**The market price.** At €5.00 people want 40 cups a day, and cafés sell exactly 40.", 26, 306, -5],
    ["error", "How do I fix this?", "`items` is **undefined** on the first render. Give it a default:\n\n```jsx\nfunction Cart({ items = [] }) {\n```", 540, 340, 5],
    ["train", "What does it say about Sevilla?", "**Your train is 25 minutes late.**\n\n- Platform **4**\n- Leaves at about **09:30**", 26, 822, -5],
    ["circuit", "Walk me through this", "1. Add the resistors: 4 Ω + 2 Ω = **6 Ω**\n2. Use Ohm’s law: `I = U / R`\n3. 12 V / 6 Ω = **2 A**", 540, 856, 5],
  ];
  list.forEach(([name, question, answer, x, y, tilt], index) => {
    const frame = chat(name), beat = 32 + index * .5;
    cue(29 + index * .1, () => says(frame).capture(frame.src.split("case=")[1] === "train" ? "trains" : name === "error" ? "code" : name));
    cue(30 + index * .1, () => { const field = frame.contentDocument.querySelector("#prompt"); field.value = question; field.dispatchEvent(new Event("input", { bubbles: true })); press(frame, "#send")(); });
    put(frame, { x: x + (index % 2 ? 260 : -260), y: y + 160, s: .9, ry: tilt * 6, blur: 8 });
    to(frame, beat, 1.2, { x, y, s: 1.1, ry: 0, blur: 0, o: 1 }); sfx(beat, "pop", { note: index, pan: index % 2 ? .45 : -.45 });
    cue(33.1 + index * .45, () => says(frame).say(answer, time(2.2)));
    cue(35.5 + index * .45, () => says(frame).end({ durationMs: 2400 + index * 300 }));
    // Each one folds into a small bar, which is what the button in its corner does.
    const folds = 37.1 + index * .25;
    cue(folds, press(frame, "#fold")); sfx(folds, "fold", { note: index });
    to(frame, folds + .3, .85, { s: 1.9, x: 250 + index * 14, y: 470 + index * 116 }, ease.pop);
    to(frame, 39.15 + index * .06, .6, { x: 60, y: 640 + index * 70, s: 1.2, o: 0, blur: 8 }, ease.in);
  });
  sfx(33.1, "write", { length: 3.6 });
}

// ================= 6. The window =================
scene(39.3, "meadow");
const app = make('<div class="app" style="width:900px;height:850px"><iframe src="ui/index.html?case=main"></iframe></div>');
const main = app.firstChild;
frames.push(main);
{
  const row = (id) => `.thread[data-id="${id}"]`;
  const hover = (id, on = true) => () => { const item = main.contentDocument.querySelector(row(id)).parentElement; item.dispatchEvent(new (main.contentWindow.PointerEvent)(on ? "pointerenter" : "pointerleave", { pointerType: "mouse" })); };
  badge(39.9, 63.4, "Asc Desktop", "ui/icons/meadow.png");
  caption(40, 45.4, "Every chat, *at a glance.*");
  put(app, { x: 260, y: 700, s: 1.6, ry: -16, rx: 6 });
  to(app, 39.6, 1.5, { o: 1, x: 40, y: 300, s: 1.94, ry: 0, rx: 0 });
  to(app, 40.95, 1.5, { y: 96 }, ease.both);
  const hood = make('<div class="hood" data-theme="meadow"></div>'); words.prepend(hood); to(hood, 40.7, .6, { o: 1 }, ease.soft); to(hood, 44.7, .6, { o: 0 }, ease.soft);
  appear(40.6, 900, 1200); go(40.7, .8, spot(main, row("t2"), .6, .5));
  cue(41.4, hover("t2")); sfx(41.9, "soft");
  go(42.3, .55, spot(main, row("t3"), .62, .5)); cue(42.75, () => { hover("t2", false)(); hover("t3")(); }); sfx(42.8, "soft", { note: 1 });
  go(43.3, .6, spot(main, row("t1"), .5, .5)); cue(43.5, hover("t3", false));
  tap(44, press(main, row("t1")));
  to(app, 44.15, 1.0, { x: 36, y: 290, s: 1.12 }, ease.both); sfx(44.15, "whoosh");
  go(45.2, .7, spot(main, "#new", .4, .5));
  tap(46, press(main, "#new"));
  caption(46, 49.6, "Start somewhere *calm.*");
  go(46.4, 1.1, () => [1000, 1330]); vanish(47.1);
  to(app, 46.6, 3.2, { x: -96, y: 294, s: 1.23 }, ease.both);

  // One theme on every beat.
  caption(50, 55.3, "In *eight landscapes.*", { accent: "#fff" });
  to(app, 49.7, .7, { x: 58, y: 286, s: 1.071 }, ease.both);
  const icons = make(`<div class="icons">${Object.keys(COLORS).map((name) => `<img src="ui/icons/${name}.png" data-name="${name}">`).join("")}</div>`, set, { y: 1290 });
  to(icons, 49.8, .8, { o: 1, y: 1238 }, ease.pop);
  ["aurora", "sunset", "coast", "sakura", "canyon", "glacier"].forEach((name, index) => {
    const beat = 50 + index;
    scene(beat, name, .35);
    cue(beat, () => says(main).theme(name));
    to(app, beat, .1, { s: 1.09, x: 50 }, ease.soft); to(app, beat + .1, .7, { s: 1.071, x: 58 }, ease.soft);
    const icon = icons.querySelector(`[data-name=${name}]`);
    span(beat, .9, (p, now) => { const lift = Math.sin(Math.min(1, (now - beat) / .9) ** .5 * Math.PI); icon.style.transform = `translateY(${-16 * lift}px) scale(${1 + .42 * lift})`; });
    sfx(beat, "theme", { note: index });
  });
  to(app, 55.45, .75, { s: .9, x: 135, y: 420, o: 0, blur: 10 }, ease.in); to(icons, 55.4, .5, { o: 0, y: 1300 }, ease.in);
}

// ================= 7. It can act =================
scene(55.4, "sunset");
{
  const act = chat("act");
  caption(56, 63.4, "It can act. *You approve.*", { accent: COLORS.sunset });
  cue(54.6, () => says(act).capture("code"));
  put(act, { x: 27, y: 460, s: 2.05, rx: -14 }); to(act, 55.8, 1.1, { o: 1, y: 296, s: 2.19, rx: 0 }); sfx(55.9, "whoosh");
  type(56.2, .85, act, "Fix this and run the tests");
  appear(56.3, 980, 1290); go(56.4, .75, spot(act, "#send")); tap(57.25, press(act, "#send"));
  const change = { action: "change", detail: "src/Cart.jsx\n- export function Cart({ items }) {\n+ export function Cart({ items = [] }) {", folder: null, reason: null };
  const command = { action: "command", detail: "npm test", folder: "~/shop", reason: null };
  const allow = ".question .button.primary";
  cue(57.8, () => { says(act).step(0, { action: "read", detail: "src/Cart.jsx", outcome: "done" }); says(act).ask({ question: "Make this change?", approval: change }); }); sfx(57.8, "ask");
  go(58, .8, spot(act, allow)); tap(59, press(act, allow));
  cue(59.05, () => says(act).step(1, { action: "change", detail: "src/Cart.jsx", outcome: "done" }));
  cue(59.6, () => says(act).ask({ question: "Run this command?", approval: command })); sfx(59.6, "ask");
  go(59.7, .7, spot(act, allow)); tap(60.6, press(act, allow));
  cue(60.65, () => says(act).step(2, { action: "command", detail: "npm test", outcome: "running" }));
  cue(61.3, () => says(act).step(2, { action: "command", detail: "npm test", outcome: "done" }));
  cue(61.35, () => says(act).say("**Fixed.** The cart now starts empty, and all 12 tests pass.", time(.8))); sfx(61.35, "right");
  cue(62.25, () => says(act).end({ durationMs: 9200 }));
  go(61, 1, () => [1000, 1300]); vanish(61.4);
  to(act, 63.4, .7, { y: 180, s: 2.05, x: 60, o: 0, blur: 10 }, ease.in);
}

// ================= 8. Asc =================
scene(63.5, "meadow", .8);
{
  sfx(62.6, "rise", { length: 1.4 });
  const brand = make('<svg class="brand" viewBox="0 0 224 108"><path fill="#fff" fill-rule="evenodd" d="M1 100 37 5Q39 0 44 0H60Q65 0 67 5L102 100Q104 106 99 106H83Q80 106 78 101L70 79H32L24 101Q23 106 18 106H5Q-1 106 1 100ZM39 60H64L52 22Z"/><path d="M105 102 98 83Q99 75 104 79C128 98 144 87 138 78C134 72 115 73 102 64C87 54 90 23 119 22C140 20 151 38 169 29C194 13 232 26 220 46Q217 52 214 48C197 33 175 42 175 65C175 89 199 95 215 80Q219 76 222 85C233 107 179 122 159 88Q148 66 160 45C148 49 132 34 119 41C111 46 115 52 131 55C154 60 158 70 157 84Q153 117 105 102Z"/></svg>');
  brand.style.setProperty("--accent", COLORS.meadow);
  put(brand, { x: 40, y: 190, s: 1.65, blur: 18 }); to(brand, 63.75, .9, { o: 1, x: 240, y: 262, s: 1, blur: 0 });
  cue(64, () => put(flash, { o: .22 })); to(flash, 64, .9, { o: 0 });
  caption(64.6, 99, "Ask your screen.", { y: 610, size: 116 });
  [["Desktop app", "macOS, Windows and Linux", 62], ["Chrome extension", "On any page you read", 552]].forEach(([name, note, x], index) => {
    const card = make(`<div class="offer" data-theme="meadow"><b>${name}</b><span>${note}</span></div>`, set, { x, y: 860 });
    to(card, 65.4 + index * .2, 1, { o: 1, y: 806 }); sfx(65.4 + index * .2, "soft", { note: index });
  });
  const note = make('<div class="note">Works with your Claude Code or Codex account</div>', set, { y: 1040 }); to(note, 66, 1, { o: 1, y: 1010 });
  const link = make('<div class="address-pill">github.com/bazylcossac/Asc</div>', set); link.style.setProperty("--accent", COLORS.meadow);
  put(link, { x: (1080 - link.offsetWidth) / 2, y: 1130, s: 1 }); to(link, 66.5, 1.1, { o: 1, y: 1086 }, ease.pop); sfx(66.6, "pop");
}

// ---------- Running ----------
cues.sort((a, b) => a.beat - b.beat);
FILM.length = BEATS * 32;
FILM.ready = (async () => {
  await Promise.all(["graph", "calc", "code", "market", "trains", "circuit", "cells", "molecule", "music", "invoice", "page"].map(async (id) => {
    const reader = new FileReader(), body = await (await fetch(`shots/${id}.png`)).blob();
    FILM.shots[id] = await new Promise((resolve) => { reader.onload = () => resolve(reader.result); reader.readAsDataURL(body); });
  }));
  await Promise.all([...document.fonts].map((font) => font.load()));
  await Promise.all(frames.map((frame) => new Promise((resolve) => { const check = () => frame.contentWindow.film && frame.contentDocument.readyState === "complete" ? resolve() : __clock.real.timeout(check, 20); check(); })));
  for (const frame of frames) frame.contentWindow.addEventListener("error", (event) => FILM.errors.push(`${frame.src}: ${event.message}`));
  for (let at = 0; at < PREROLL; at += 50) await tick(at - PREROLL);
})();
let next = 0;
/** Draws the moment `now`, in milliseconds from the start of the film. */
async function tick(now) {
  const beat = now / BEAT;
  for (; next < cues.length && cues[next].beat <= beat + 1e-6; next++) try { cues[next].run(); } catch (error) { FILM.errors.push(`${cues[next].beat}: ${error.message}`); }
  await __clock.advance(now + PREROLL);
  await Promise.all(frames.map((frame) => frame.contentWindow.__clock.advance(now + PREROLL)));
  for (const track of tracks) {
    if (track.done || track.beat > beat + 1e-6) continue;
    const p = track.length ? clamp((beat - track.beat) / track.length) : 1;
    try { track.run(track.curve(p), beat); } catch (error) { FILM.errors.push(`${track.beat}: ${error.message}`); }
    track.done = p === 1;
  }
  apply();
  await new Promise((resolve) => __clock.real.raf(resolve));
}
FILM.frame = (index) => tick(index * 1000 / 60);
