// The moving half of the sign-in screen, shared by Asc Desktop and the website.
// A shader brings the scene pictures to life, and Asc captures one thing in each and explains it.

/**
 * focus: the part of the picture to keep in view when it is cropped, from 0 to 1.
 * wind, water: the height where grass starts to sway and water starts to ripple.
 * land: where the shore covers the water, right of this place, or left of it when negative.
 * spot: center and size of what gets captured. low: the conversation goes below it.
 */
const SCENES = {
  meadow: { focus: .74, wind: .72, air: 1, stars: 1, spot: [.782, .29, .075, .13], low: true,
    ask: "What moon phase is this?", answer: "A waxing crescent. It sets a few hours after the sun, so catch it early in the evening." },
  coast: { focus: .8, wind: .86, water: .74, land: .82, stars: 1, lamp: [.826, .497], spot: [.826, .56, .085, .27],
    ask: "Why does it flash?", answer: "Every lighthouse has its own rhythm. Sailors time the flashes to know which one they see." },
  sakura: { focus: .22, wind: .12, water: .86, land: -.3, air: 2, spot: [.27, .6, .16, .2],
    ask: "When do these bloom?", answer: "Cherry trees usually open in late March or April. The flowers last about a week." },
  aurora: { focus: .82, water: .81, land: .9, sky: 1, stars: 1, spot: [.87, .22, .17, .24], low: true,
    ask: "What makes these colors?", answer: "Particles from the sun hitting the air. Oxygen glows green, nitrogen adds blue and purple." },
  sunset: { focus: .8, wind: .7, air: 4, spot: [.79, .7, .17, .17],
    ask: "Why is the sunset red?", answer: "Low sunlight crosses more air. Blue light scatters away on the way, and red gets through." },
  glacier: { focus: .7, air: 3, stars: 1, spot: [.615, .87, .16, .13],
    ask: "What are these cracks?", answer: "Crevasses. Ice splits where the glacier bends or speeds up. Snow can hide them." },
  fireflies: { focus: .15, wind: .66, air: 1, spot: [.087, .83, .085, .15],
    ask: "Can I eat these?", answer: "Don’t decide that from a picture. Several poisonous mushrooms look just like edible ones." },
  canyon: { focus: .82, wind: .88, water: .83, air: 4, spot: [.945, .675, .12, .15],
    ask: "How did this form?", answer: "Water and wind wore away the soft rock. A hard layer on top protected what is left." },
};
export const sceneNames = Object.keys(SCENES);
const nameOf = (scene) => scene[0].toUpperCase() + scene.slice(1);
/** What the scenes say, for a page that brings its own `t`. */
export const sceneTexts = Object.entries(SCENES).flatMap(([name, { ask, answer }]) => [nameOf(name), ask, answer]);

const RATIO = 1672 / 941;
/** Leaves room at the edges for the camera to move. */
const ZOOM = 1.07;
const SCENE_TIME = 11_500;
const CHANGE_TIME = 1700;

const SHADER = `precision highp float;
uniform sampler2D oldPicture, newPicture;
uniform vec4 oldView, newView, oldMove, newMove;
uniform vec3 oldLamp, newLamp, accent;
uniform vec2 oldAir, newAir, pan;
uniform float change, time, ratio;
varying vec2 at;

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1)), f.x), f.y);
}
/* 1 fireflies, 2 petals, 3 snow, 4 warm dust */
vec3 particles(vec2 p, float kind) {
  vec3 light = vec3(0);
  if (kind < .5) return light;
  if (kind < 1.5) {
    for (int n = 0; n < 16; n++) {
      float k = float(n);
      vec2 home = vec2(hash(vec2(k, 1.7)) * ratio, .5 + .48 * hash(vec2(k, 9.1)));
      home += vec2(sin(time * .31 + k * 2.1), cos(time * .43 + k * 1.3)) * .07;
      float d = length(p - home), blink = pow(.5 + .5 * sin(time * (.7 + hash(vec2(k, 4.)) * .9) + k * 5.), 2.);
      light += vec3(.95, 1., .45) * blink * (.000035 / (d * d + .00002) + .0025 / (d + .03)) * .55;
    }
    return light;
  }
  for (int n = 0; n < 3; n++) {
    float k = float(n), size = kind < 2.5 ? 3.4 + k * 1.7 : 6. + k * 4.;
    vec2 flow = kind < 2.5 ? vec2(-.085, -.075) : kind < 3.5 ? vec2(-.13, -.06) : vec2(-.03, .028);
    vec2 q = (p + flow * time * (1.25 - k * .22)) * size + k * 17.3;
    q.x += sin(time * .8 + q.y * 1.3) * .16;
    vec2 cell = floor(q), local = fract(q) - .5;
    float seed = hash(cell + k * 7.);
    if (seed < (kind < 2.5 ? .55 : .35)) continue;
    local -= (vec2(hash(cell + 3.1), hash(cell + 8.7)) - .5) * .55;
    if (kind < 2.5) {
      float turn = time * (1. + seed) + seed * 40., c = cos(turn), s = sin(turn);
      local = mat2(c, -s, s, c) * local;
      local.y *= 1.8 + 1.2 * sin(turn * 1.7);
      light += vec3(1., .56, .76) * smoothstep(.085, .05, length(local)) * (.85 - k * .2);
    } else {
      float soft = smoothstep(.09, 0., length(local)) * (kind < 3.5 ? .7 : .35 + .35 * sin(time * 1.5 + seed * 30.));
      light += (kind < 3.5 ? vec3(.86, .94, 1.) : vec3(1., .7, .4)) * soft * (.9 - k * .2);
    }
  }
  return light;
}
/* view: visible part of the picture. move: wind, water, sky and land. air: particles and stars. */
vec3 picture(sampler2D source, vec4 view, vec4 move, vec2 air, vec3 lamp) {
  vec2 uv = view.xy + at * view.zw;
  /* Near things move more than far ones. */
  uv -= pan * vec2(mix(.3, 1., uv.y), .4);
  vec2 still = uv;
  float wind = smoothstep(move.x, move.x + .45, uv.y);
  float gust = noise(vec2(uv.x * 4. - time * .5, uv.y * 3. + time * .1));
  uv.x += wind * (sin(time * 1.7 + uv.x * 38. + uv.y * 14.) * .25 + sin(time * .9 + uv.x * 11.) * .5 + (gust - .5) * 1.8) * .0042;
  float land = move.w > 0. ? smoothstep(move.w - .08, move.w, uv.x) : smoothstep(.08 - move.w, -move.w, uv.x);
  float water = smoothstep(move.y, move.y + .04, uv.y) * (1. - land);
  float wave = noise(vec2(uv.x * 22. + time * .3, uv.y * 90. - time * 1.1));
  uv += water * vec2((wave - .5) * .009, (noise(vec2(uv.x * 14., uv.y * 60. + time)) - .5) * .004);
  float sky = move.z * (1. - smoothstep(.2, .44, uv.y));
  uv += sky * vec2((noise(vec2(uv.x * 7. + time * .16, time * .13)) - .5) * .05, (noise(vec2(uv.x * 5. - time * .12, 4. + time * .1)) - .5) * .05);
  vec3 color = texture2D(source, clamp(uv, .001, .999)).rgb;
  color *= 1. + sky * (noise(vec2(uv.x * 16. - time * .5, time * .25)) - .45) * .95;
  color += color * water * pow(noise(vec2(still.x * 60. + time * .4, still.y * 170. - time * 1.4)), 5.) * 2.6;
  /* Only dark sky gets stars, so they never shine through a tree or a hill. */
  vec2 grid = still * vec2(RATIO, 1.) * 46.;
  float star = hash(floor(grid)), dark = 1. - smoothstep(.1, .26, dot(color, vec3(.33)));
  vec2 place = fract(grid) - .5 - (vec2(hash(floor(grid) + 2.), hash(floor(grid) + 5.)) - .5) * .6;
  color += air.y * step(.955, star) * dark * (1. - smoothstep(.3, .52, still.y)) * smoothstep(.075, 0., length(place)) * (.25 + .75 * pow(.5 + .5 * sin(time * (1. + star) * 1.4 + star * 90.), 3.));
  float run = fract(time / 9.) * 9., row = floor(time / 9.);
  if (air.y > .5 && run < .9) {
    vec2 head = vec2(.25 + .5 * hash(vec2(row, 2.)), .06 + .14 * hash(vec2(row, 6.))) + vec2(-.34, .13) * run;
    vec2 away = (at - head) * vec2(ratio, 1.), way = normalize(vec2(.34 * ratio, -.13));
    float along = dot(away, way), off = abs(dot(away, vec2(-way.y, way.x)));
    color += smoothstep(.0028, 0., off) * step(0., along) * smoothstep(.2, 0., along) * sin(run / .9 * 3.14) * .85;
  }
  vec2 beam = (still - lamp.xy) * vec2(RATIO, 1.);
  float turn = cos(time * .75) * sign(beam.x), spread = .006 + abs(beam.x) * .11;
  color += lamp.z * vec3(1., .82, .5) * (pow(max(turn, 0.), 3.) * smoothstep(spread, 0., abs(beam.y)) * exp(-abs(beam.x) * 3.2) * .75
    + .0016 / (dot(beam, beam) + .004) * (.55 + .45 * abs(turn)));
  return color + particles(at * vec2(ratio, 1.), air.x);
}
void main() {
  vec3 color = change < 1. ? picture(oldPicture, oldView, oldMove, oldAir, oldLamp) : vec3(0);
  if (change > 0.) {
    float order = (1. - at.y) * .45 + at.x * .3 + noise(at * vec2(ratio, 1.) * 4.) * .3 + noise(at * 15.) * .07;
    float shown = change >= 1. ? 1. : smoothstep(order - .02, order + .16, change * 1.3 - .02);
    color = mix(color, picture(newPicture, newView, newMove, newAir, newLamp), shown);
    color += accent * shown * (1. - shown) * 1.1;
  }
  color *= 1. - .3 * smoothstep(.75, 1., at.y) - .22 * smoothstep(.14, 0., at.y);
  gl_FragColor = vec4(color, 1.);
}`.replaceAll("RATIO", RATIO.toFixed(4));

function element(tag, name, ...children) {
  const item = document.createElement(tag);
  if (name) item.className = "scenery-" + name;
  item.append(...children);
  return item;
}

/** Returns `null` without WebGL. The picture then stays still. */
function createPainter(canvas) {
  const gl = canvas.getContext("webgl", { antialias: false, alpha: false });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, "attribute vec2 corner; varying vec2 at; void main() { at = vec2(corner.x, 1. - corner.y); gl_Position = vec4(corner * 2. - 1., 0, 1); }"],
    [gl.FRAGMENT_SHADER, SHADER],
  ]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, "corner");
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  const places = {};
  const place = (name) => places[name] ??= gl.getUniformLocation(program, name);
  const textures = new Map();
  function texture(image) {
    if (!textures.has(image)) {
      textures.set(image, gl.createTexture());
      gl.bindTexture(gl.TEXTURE_2D, textures.get(image));
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
      for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
    return textures.get(image);
  }
  function use(slot, prefix, { image, name }, view) {
    const { wind = 2, water = 2, land = 2, sky = 0, air = 0, stars = 0, lamp } = SCENES[name];
    const picture = texture(image);
    gl.activeTexture(gl.TEXTURE0 + slot);
    gl.bindTexture(gl.TEXTURE_2D, picture);
    gl.uniform1i(place(prefix + "Picture"), slot);
    gl.uniform4f(place(prefix + "View"), ...view);
    gl.uniform4f(place(prefix + "Move"), wind, water, sky, land);
    gl.uniform2f(place(prefix + "Air"), air, stars);
    gl.uniform3f(place(prefix + "Lamp"), ...(lamp || [0, 0]), lamp ? 1 : 0);
  }
  return {
    draw({ from, to, change, time, pan, accent }) {
      if (gl.isContextLost()) return;
      gl.viewport(0, 0, canvas.width, canvas.height);
      use(0, "old", from.scene, from.view);
      use(1, "new", to.scene, to.view);
      gl.uniform1f(place("change"), change);
      gl.uniform1f(place("time"), time);
      gl.uniform1f(place("ratio"), canvas.width / canvas.height);
      gl.uniform2f(place("pan"), ...pan);
      gl.uniform3f(place("accent"), ...accent);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    end: () => gl.getExtension("WEBGL_lose_context")?.loseContext(),
  };
}

/**
 * Fills `host` with the moving scene.
 * @param {HTMLElement} host
 * @param {{ folder: string, t?: (text: string, values?: Record<string, unknown>) => string, first?: string, onScene?: (name: string) => void, onUse?: (name: string) => void }} options
 * `onScene` hears about every scene shown. `onUse` adds a button that picks the scene as the theme.
 */
export function startScenery(host, { folder, t = (text) => text, first = "meadow", onScene = () => {}, onUse }) {
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const canvas = element("canvas", "canvas");
  const marks = element("div", "marks", element("i"), element("i"), element("i"), element("i"));
  const pointer = element("div", "pointer");
  pointer.innerHTML = '<svg viewBox="0 0 32 32"><path d="M4 3l23 13-10 2-5 9Z"/></svg>';
  const shot = element("div", "shot");
  const ask = element("p", "ask");
  const answer = element("p", "answer");
  const chat = element("div", "chat", element("div", "question", shot, ask), answer);
  // The camera moves this box in every frame. The parts inside keep their own transitions.
  const target = element("div", "target", marks, pointer);
  const demo = element("div", "demo", target, chat);
  demo.setAttribute("aria-hidden", "true");

  const title = element("strong");
  const use = element("button", "use");
  use.type = "button";
  use.hidden = !onUse;
  const pause = element("button", "pause");
  pause.type = "button";
  const steps = element("div", "steps");
  const bar = element("div", "bar", element("div", "caption", title, use, pause), steps);
  for (const name of sceneNames) {
    const step = element("button", "step", element("i"));
    step.type = "button";
    step.setAttribute("aria-label", `${t("Show")} ${t(nameOf(name))}`);
    step.onclick = () => play(name);
    steps.append(step);
  }
  host.classList.add("scenery");
  host.append(canvas, demo, bar);

  let painter = createPainter(canvas);
  if (!painter) canvas.hidden = true;
  const images = new Map();
  let current, previous, changedAt = 0, clock = 0, last = 0, frame = 0, turn = 0;
  let paused = false, ended = false, width = 1, height = 1, accent = [1, 1, 1];
  let lean = [0, 0], aim = [0, 0], pan = [0, 0];
  /** Waits measured in scene time, so a pause also stops the demonstration. */
  let waits = [];
  const wait = (time) => new Promise((resolve) => waits.push([clock + time, resolve]));

  function load(name) {
    if (!images.has(name)) {
      const image = new Image();
      image.src = `${folder}${name}.webp`;
      images.set(name, image.decode().then(() => ({ name, image })));
    }
    return images.get(name);
  }

  /** The visible part of the picture as left, top, width and height from 0 to 1. */
  function view(name) {
    const across = Math.min(1, width / height / RATIO) / ZOOM;
    const down = Math.min(1, RATIO / (width / height)) / ZOOM;
    const edge = (1 - 1 / ZOOM) / 2;
    const left = Math.max(edge, Math.min(1 - edge - across, SCENES[name].focus - across / 2));
    return [left, 1 - edge - down, across, down];
  }

  /** Where the captured thing is on the screen now, following the camera. */
  function spot() {
    const [x, y, wide, tall] = SCENES[current.name].spot;
    const [left, top, across, down] = view(current.name);
    const w = Math.max(52, wide / across * width), h = Math.max(52, tall / down * height);
    const centerX = (x - left + pan[0] * (.3 + .7 * y)) / across * width;
    const centerY = (y - top + pan[1] * .4) / down * height;
    const inside = (value, size, whole) => Math.max(14, Math.min(whole - size - 14, value - size / 2));
    return { x: inside(centerX, w, width), y: inside(centerY, h, height - 50), w, h };
  }

  function place() {
    const { x, y, w, h } = spot();
    demo.style.setProperty("--x", x + "px");
    demo.style.setProperty("--y", y + "px");
    demo.style.setProperty("--w", w + "px");
    demo.style.setProperty("--h", h + "px");
  }

  function crop() {
    const { x, y, w, h } = spot();
    const [left, top, across, down] = view(current.name);
    const zoom = 64 / Math.max(w, h);
    shot.style.width = w * zoom + "px";
    shot.style.height = h * zoom + "px";
    shot.style.backgroundImage = `url("${folder}${current.name}.webp")`;
    shot.style.backgroundSize = `${width / across * zoom}px ${height / down * zoom}px`;
    shot.style.backgroundPosition = `${-(left / across * width + x) * zoom}px ${-(top / down * height + y) * zoom}px`;
  }

  async function write(target, text, every, live) {
    // Japanese and Chinese have no spaces, so they arrive two letters at a time.
    for (const part of text.match(/[\u3000-\u9fff\uff00-\uffef]{1,2}|[^\s\u3000-\u9fff\uff00-\uffef]+\s*/g)) {
      if (!live()) return;
      target.append(Object.assign(document.createElement("span"), { textContent: part }));
      await wait(every);
    }
  }

  async function demonstrate(live) {
    const { low } = SCENES[current.name];
    const [question, reply] = [t(SCENES[current.name].ask), t(SCENES[current.name].answer)];
    demo.dataset.low = !!low;
    ask.textContent = "";
    answer.textContent = "";
    place();
    if (still) {
      crop();
      ask.textContent = question;
      answer.textContent = reply;
      demo.dataset.step = "answer";
      return;
    }
    await wait(1100);
    if (!live()) return;
    demo.dataset.step = "point";
    await wait(850);
    if (!live()) return;
    demo.dataset.step = "drag";
    await wait(1000);
    if (!live()) return;
    // The captured piece flies from the frame into the conversation.
    crop();
    demo.dataset.step = "ask";
    const from = marks.getBoundingClientRect(), to = shot.getBoundingClientRect();
    if (to.width) {
      shot.animate([
        { transformOrigin: "0 0", transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})` },
        { transformOrigin: "0 0", transform: "none" },
      ], { duration: 720, easing: "cubic-bezier(.32, .72, 0, 1)" });
    }
    await wait(520);
    await write(ask, question, 85, live);
    await wait(420);
    if (!live()) return;
    demo.dataset.step = "answer";
    await write(answer, reply, 75, live);
  }

  async function play(name) {
    const mine = ++turn;
    const live = () => mine === turn && !ended;
    waits = [];
    demo.dataset.step = "away";
    let next;
    try {
      next = await load(name);
    } catch {
      return;
    }
    if (!live()) return;
    // A picked scene can replace one that is still arriving.
    previous = current || next;
    current = next;
    changedAt = previous === next ? -CHANGE_TIME : clock;
    if (!painter) host.style.backgroundImage = `url("${folder}${name}.webp")`;
    title.textContent = t(nameOf(name));
    use.textContent = t("Use this theme");
    const index = sceneNames.indexOf(name);
    for (const [order, step] of [...steps.children].entries()) {
      step.dataset.state = order < index ? "past" : order === index ? "now" : "next";
      if (order === index) step.setAttribute("aria-current", "true");
      else step.removeAttribute("aria-current");
    }
    host.dataset.theme = name;
    onScene(name);
    accent = getComputedStyle(marks.firstChild).borderTopColor.match(/[\d.]+/g).slice(0, 3).map((part) => part / 255);
    const following = sceneNames[(index + 1) % sceneNames.length];
    void load(following).catch(() => {});
    draw();
    void demonstrate(live);
    if (still) return;
    await wait(SCENE_TIME);
    if (live()) void play(following);
  }

  function draw() {
    if (!current) return;
    const progress = still ? 1 : Math.min(1, (clock - changedAt) / CHANGE_TIME);
    steps.style.setProperty("--progress", still ? 1 : Math.min(1, (clock - Math.max(0, changedAt)) / SCENE_TIME));
    painter?.draw({
      from: { scene: previous, view: view(previous.name) },
      to: { scene: current, view: view(current.name) },
      change: 1 - (1 - progress) ** 2, time: clock / 1000, pan, accent,
    });
  }

  function tick(now) {
    frame = requestAnimationFrame(tick);
    // A hidden window skips frames. The scene continues where it was.
    const passed = Math.min(50, now - (last || now));
    last = now;
    if (paused) return;
    clock += passed;
    lean = lean.map((value, side) => value + (aim[side] - value) * Math.min(1, passed / 500));
    pan = [Math.sin(clock / 5200) * .01 + lean[0] * .012, Math.sin(clock / 7100) * .006 + lean[1] * .008];
    for (const [time, resolve] of waits.filter(([time]) => time <= clock)) resolve(time);
    waits = waits.filter(([time]) => time > clock);
    if (current && demo.dataset.step !== "away") place();
    draw();
  }

  function setPaused(next) {
    paused = next;
    host.dataset.paused = paused;
    pause.setAttribute("aria-label", paused ? t("Play animation") : t("Pause animation"));
    pause.innerHTML = paused ? '<svg viewBox="0 0 24 24"><path d="M8 5l11 7-11 7Z"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>';
  }
  pause.onclick = () => setPaused(!paused);
  pause.hidden = still;
  setPaused(false);
  use.onclick = () => {
    onUse(current.name);
    use.textContent = t("Theme set");
  };
  const follow = (event) => { aim = [event.clientX / innerWidth - .5, event.clientY / innerHeight - .5]; };
  if (!still) window.addEventListener("pointermove", follow);
  const resize = new ResizeObserver(([{ contentRect }]) => {
    if (!contentRect.width || !contentRect.height) return;
    ({ width, height } = contentRect);
    // More pixels cost battery and add nothing to a painted picture.
    const density = Math.min(devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    if (current) place();
    draw();
  });
  resize.observe(host);
  if (!still) frame = requestAnimationFrame(tick);
  void play(sceneNames.includes(first) ? first : "meadow");

  return function stop() {
    ended = true;
    turn++;
    cancelAnimationFrame(frame);
    resize.disconnect();
    window.removeEventListener("pointermove", follow);
    painter?.end();
    painter = null;
    host.replaceChildren();
  };
}
