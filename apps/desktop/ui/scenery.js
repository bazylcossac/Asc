// The moving half of the sign-in screen, shared by Asc Desktop and the website.
// A shader brings the scene pictures to life, and Asc captures one thing in each and explains it.

/**
 * focus: the part of the picture to keep in view when it is cropped, from 0 to 1.
 * anchored: keep the focus at the same fraction of the window width instead of centering it.
 * wind: the height where plants start to sway. horizon: the height where the water begins.
 * swell: 1 for a sea with waves, 0 for a calm lake or river. sky: 1 when the sky itself moves.
 * spot: center and size of what gets captured. low: the conversation goes below it.
 */
const SCENES = {
  meadow: { focus: .74, wind: .72, air: 1, stars: 1, spot: [.782, .29, .075, .13], low: true,
    ask: "What moon phase is this?", answer: "A waxing crescent. It sets a few hours after the sun, so catch it early in the evening." },
  coast: { focus: .8, wind: .64, horizon: .784, swell: 1, stars: 1, lamp: [.826, .497], spot: [.826, .56, .085, .27],
    ask: "Why does it flash?", answer: "Every lighthouse has its own rhythm. Sailors time the flashes to know which one they see." },
  sakura: { focus: .22, wind: .12, horizon: .834, air: 2, spot: [.27, .6, .16, .2],
    ask: "When do these bloom?", answer: "Cherry trees usually open in late March or April. The flowers last about a week." },
  aurora: { focus: .82, horizon: .805, sky: 1, stars: 1, spot: [.87, .22, .17, .24], low: true,
    ask: "What makes these colors?", answer: "Particles from the sun hitting the air. Oxygen glows green, nitrogen adds blue and purple." },
  sunset: { focus: .8, wind: .7, air: 4, spot: [.79, .7, .17, .17],
    ask: "Why is the sunset red?", answer: "Low sunlight crosses more air. Blue light scatters away on the way, and red gets through." },
  glacier: { focus: .7, air: 3, stars: 1, spot: [.615, .87, .16, .13],
    ask: "What are these cracks?", answer: "Crevasses. Ice splits where the glacier bends or speeds up. Snow can hide them." },
  fireflies: { focus: .15, wind: .66, air: 1, spot: [.087, .83, .085, .15],
    ask: "Can I eat these?", answer: "Don’t decide that from a picture. Several poisonous mushrooms look just like edible ones." },
  canyon: { focus: .82, wind: .74, horizon: .825, air: 4, spot: [.945, .675, .12, .15],
    ask: "How did this form?", answer: "Water and wind wore away the soft rock. A hard layer on top protected what is left." },
  dark: { focus: .716, anchored: true, horizon: .839, stars: .42, spot: [.716, .574, .075, .13],
    ask: "What moon phase is this?", answer: "A full moon. The entire side facing us is lit by the Sun." },
  light: { focus: .288, anchored: true, wind: .7, spot: [.48, .85, .19, .13],
    ask: "Why is there mist in the valley?", answer: "Cool air settles in the valley overnight. As it cools, water vapor condenses into tiny droplets." },
};
/**
 * Outlines in percent of the picture. Only `water` ripples, so the shores and rocks stay still.
 * `plants` are what the wind moves. A scene without them lets it move everything but the water.
 */
const OUTLINES = {
  dark: {
    water: ["26 84 80 84 93 85 87 93 81 96 76 100 27 100 22 97 14 93 11 94 12 89 9 91 8 85"],
  },
  light: {
    plants: ["0 72 8 80 7 87 14 85 16 93 22 87 21 94 35 99 35 100 0 100", "72 100 82 96 84 91 85 95 87 85 91 88 95 80 100 79 100 100"],
  },
  coast: {
    water: ["0 78 3 76.5 6 75 10 73 14 74 17 77 19 78.4 60 78.8 68.5 79.2 68 81.5 66.5 84 66.5 86 72 86 74 82.5 78.5 81.5 77 85 76 86.5 75 86 73 87 71.5 89 72 90 79 90 78 91 74 90.5 72.5 90.3 71 91.5 68 89.5 66 88.2 63 88.2 61.5 90 60 93.5 58.5 93 56 92.2 54 92.2 52 94.2 50 96.5 48 96 46 97 48 98 50 97.6 55 97.5 58.5 98 64 97 68 93 66 98.5 65.5 100 0 100"],
    plants: ["75 71.2 80 69.8 86 69.5 94 65.5 100 62 100 72 90 72 82 78 83 73", "79 92 79.5 86 84 82 88 79 90 73 97 72 100 76 100 100 89 100 92 90 87 88 82 92"],
  },
  sakura: {
    water: ["13 83.5 86 83.5 84.5 86 82 87.2 88 88 100 88.2 100 100 42 100 36 97 40 94 31 91.5 26 93 24 92 22 90 18 88.5 16 86.5"],
  },
  aurora: {
    water: ["18 80.6 77 80.6 75.3 82.1 88 82.1 87 83 84 84 81.5 86 86 86 86.5 86.5 91.5 86.6 91.5 87.6 100 87.7 100 89.5 97 90 93 92 91 93.5 89.5 94.5 88.5 96 86 96 84 97 82.5 98.5 79 100 24.5 100 23 98.5 21 98 19.5 98.2 18 96 16.5 94.6 14 94.1 12.2 94.8 11.5 93.5 9.5 92.5 8 90 4 90 2 88 0 88 0 87 5 86.7 12 86.3 11 85 9.5 84 13.5 83.8 13 83.3 20.5 83 18.5 81.6"],
  },
  canyon: {
    water: ["66 82.6 60.5 83.6 59 84.2 59 84.8 62 85.3 66 85.6 69 86 71.7 87.2 70.5 88 66 89 62 90 57 91.5 55 92.3 56 93.5 60 94.3 66 94.6 71 95.2 74.5 96.3 73 98.2 70 100 59 100 57.5 99.5 57.5 97.2 49.5 97 49 94 46.5 93.5 43.5 93.8 43 95.5 41 94.5 40 93 42 91.5 47 90.3 50 89.7 56 88.8 61 88 64 87.7 65.3 87 64 86.3 60 85.6 56.5 84.9 55 84.3 58 83.4 62 83.2"],
    plants: ["0 72 8 75 11 87 17 90 17 98 9 97 0 90", "27 92 32 92 38 98 29 99", "40 95 47 98 46 100 41 100", "90 82 94 78 97 78 100 82 100 96 90 96", "74 98 78 93 83 91 90 87 90 92 82 94 80 100 72 100"],
  },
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
uniform sampler2D oldPicture, newPicture, oldPlaces, newPlaces;
uniform vec4 oldView, newView, oldMove, newMove;
uniform vec3 oldLamp, newLamp, accent;
uniform vec2 oldAir, newAir, pan;
uniform float change, time, ratio, shade;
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
/* view: visible part of the picture. places: red is water, green is what the wind moves.
   move: wind, horizon, sky and swell. air: particles and stars. */
vec3 picture(sampler2D source, sampler2D places, vec4 view, vec4 move, vec2 air, vec3 lamp) {
  vec2 uv = view.xy + at * view.zw;
  /* Near things move more than far ones. */
  uv -= pan * vec2(mix(.3, 1., uv.y), .4);
  vec2 still = uv;
  vec2 here = texture2D(places, uv).rg;
  float water = here.r, wind = here.g * smoothstep(move.x, move.x + .45, uv.y);
  float gust = noise(vec2(uv.x * 4. - time * .5, uv.y * 3. + time * .1));
  uv.x += wind * (sin(time * 1.7 + uv.x * 38. + uv.y * 14.) * .25 + sin(time * .9 + uv.x * 11.) * .5 + (gust - .5) * 1.8) * .0042;
  /* The rows of ripples get closer and calmer towards the horizon, and come towards the viewer. */
  float depth = clamp((still.y - move.y) / (1. - move.y), 0., 1.), near = .12 + .88 * depth, row = 1. / (depth + .2);
  float ripple = sin(row * 9. + time * 1.1 + sin(still.x * 9. + time * .35) * 1.2) * .6 + sin(row * 17. + time * .8 + still.x * 13.) * .4;
  vec2 shift = vec2(ripple * .0022 * (1. - .8 * move.w), 0.);
  /* On a sea the water goes round in circles while the wave passes to the shore. */
  float swell = still.x * 8. + depth * 5. - time * .75, chop = still.x * 19. - depth * 9. - time * 1.15;
  shift += move.w * (vec2(cos(swell), sin(swell)) * .0045 + vec2(cos(chop), sin(chop)) * .0016);
  shift *= near;
  /* Next to a rock the picture must not come from the rock. */
  uv += water * texture2D(places, uv + shift).r * shift;
  float sky = move.z * (1. - smoothstep(.2, .44, uv.y));
  uv += sky * vec2(sin(uv.y * 5. + uv.x * 4. + time * .35) * .006 + sin(uv.x * 9. - time * .28) * .005, sin(uv.x * 6. + time * .4) * .008);
  vec3 color = texture2D(source, clamp(uv, .001, .999)).rgb;
  /* Foam drifts a little and starts again. Two copies take turns, so the start never shows. */
  if (move.w * water > .01) {
    vec2 drift = vec2(.006, .002) * near * move.w * water;
    float first = fract(time * .14), second = fract(first + .5);
    vec2 one = drift * (first - .5), two = drift * (second - .5);
    one *= texture2D(places, uv - one).r;
    two *= texture2D(places, uv - two).r;
    color = mix(texture2D(source, clamp(uv - one, .001, .999)).rgb, texture2D(source, clamp(uv - two, .001, .999)).rgb, abs(1. - 2. * first));
  }
  color *= 1. + sky * (noise(vec2(uv.x * 22. - time * .35, time * .2)) - .45) * .6;
  /* Light on the water glitters where the picture already has it. A power keeps gold from turning green. */
  float bright = smoothstep(.2, .7, dot(color, vec3(.33)));
  float glitter = water * (1. - .85 * move.w) * (noise(vec2(still.x * 24. + time * .2, row * 13. + time * .9)) - .5);
  color = pow(color, vec3(1. - glitter * (.2 + .8 * bright)));
  /* Only dark sky gets stars, so they never shine through a tree or a hill. */
  vec2 grid = still * vec2(RATIO, 1.) * 46.;
  float star = hash(floor(grid)), dark = 1. - smoothstep(.1, .26, dot(color, vec3(.33)));
  vec2 place = fract(grid) - .5 - (vec2(hash(floor(grid) + 2.), hash(floor(grid) + 5.)) - .5) * .6;
  color += air.y * step(.955, star) * dark * (1. - smoothstep(.3, .52, still.y)) * smoothstep(.075, 0., length(place)) * (.25 + .75 * pow(.5 + .5 * sin(time * (1. + star) * 1.4 + star * 90.), 3.));
  float run = fract(time / 9.) * 9., count = floor(time / 9.);
  if (air.y > .5 && run < .9) {
    vec2 head = vec2(.25 + .5 * hash(vec2(count, 2.)), .06 + .14 * hash(vec2(count, 6.))) + vec2(-.34, .13) * run;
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
  vec3 color = change < 1. ? picture(oldPicture, oldPlaces, oldView, oldMove, oldAir, oldLamp) : vec3(0);
  if (change > 0.) {
    float order = (1. - at.y) * .45 + at.x * .3 + noise(at * vec2(ratio, 1.) * 4.) * .3 + noise(at * 15.) * .07;
    float shown = change >= 1. ? 1. : smoothstep(order - .02, order + .16, change * 1.3 - .02);
    color = mix(color, picture(newPicture, newPlaces, newView, newMove, newAir, newLamp), shown);
    color += accent * shown * (1. - shown) * 1.1;
  }
  color *= 1. - shade * (.3 * smoothstep(.75, 1., at.y) + .22 * smoothstep(.14, 0., at.y));
  gl_FragColor = vec4(color, 1.);
}`.replaceAll("RATIO", RATIO.toFixed(4));

function element(tag, name, ...children) {
  const item = document.createElement(tag);
  if (name) item.className = "scenery-" + name;
  item.append(...children);
  return item;
}

/** Paints the outlines of a scene for the shader. The small size makes their edges soft. */
function paintPlaces(name) {
  const { water = [], plants } = OUTLINES[name] || {};
  const canvas = document.createElement("canvas");
  canvas.width = 192;
  canvas.height = 108;
  const pen = canvas.getContext("2d");
  pen.fillStyle = plants ? "#000" : "#0f0";
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.scale(canvas.width / 100, canvas.height / 100);
  for (const [color, outlines] of [["#f00", water], ["#0f0", plants || []]]) {
    pen.fillStyle = color;
    for (const outline of outlines) pen.fill(new Path2D(`M${outline}Z`));
  }
  return canvas;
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
  const outlines = new Map();
  const placesOf = (name) => {
    if (!outlines.has(name)) outlines.set(name, paintPlaces(name));
    return outlines.get(name);
  };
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
    const { wind = 2, horizon = .9, swell = 0, sky = 0, air = 0, stars = 0, lamp } = SCENES[name];
    for (const [part, unit, source] of [["Picture", slot, image], ["Places", slot + 2, placesOf(name)]]) {
      const made = texture(source);
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, made);
      gl.uniform1i(place(prefix + part), unit);
    }
    gl.uniform4f(place(prefix + "View"), ...view);
    gl.uniform4f(place(prefix + "Move"), wind, horizon, sky, swell);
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
      // Keep the white sky and mist bright at the edges of the light theme.
      gl.uniform1f(place("shade"), (from.scene.name === "light" ? 0 : 1 - change) + (to.scene.name === "light" ? 0 : change));
      gl.uniform1f(place("time"), time);
      gl.uniform1f(place("ratio"), canvas.width / canvas.height);
      gl.uniform2f(place("pan"), ...pan);
      gl.uniform3f(place("accent"), ...accent);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    end: () => gl.getExtension("WEBGL_lose_context")?.loseContext(),
  };
}

/** The visible part of the picture as left, top, width and height from 0 to 1. */
function viewOf(name, width, height) {
  const across = Math.min(1, width / height / RATIO) / ZOOM;
  const down = Math.min(1, RATIO / (width / height)) / ZOOM;
  const edge = (1 - 1 / ZOOM) / 2;
  // Keep the sun and moon off-center even when the window is narrow.
  const { focus, anchored } = SCENES[name];
  const origin = focus - across * (anchored ? focus : .5);
  const left = Math.max(edge, Math.min(1 - edge - across, origin));
  return [left, 1 - edge - down, across, down];
}

const pictureOf = (folder, name) => {
  const image = new Image();
  image.src = `${folder}${name}.webp`;
  return image.decode().then(() => ({ name, image }));
};

/**
 * The shortest time between two pictures. A little under 1/60 s, so a screen shows every first,
 * second, third or fourth of its frames, always the same one: 60 of 60, 120 or 240 Hz, 72 of 144 Hz.
 */
const FRAME_TIME = 13;
/** The timer ends this much earlier, because timers can be late. */
const TIMER_SPARE = 2;
/** The movement slows down and starts again in this time instead of stopping at once. */
const EASE_TIME = 450;

/**
 * Calls `step` with the milliseconds since the last picture, about 60 times a second. A fast
 * screen would wake the page for each of its frames, so a timer waits between the pictures.
 * With `rests` the movement stops while the user works in another window.
 */
function animate(step, rests) {
  let frame = 0, timer = 0, last = 0, seen = 0, speed = 1, fast = false, on = true, focused = !rests || document.hasFocus();
  if (!focused) speed = 0;

  function tick(now) {
    frame = 0;
    const gap = now - seen;
    seen = now;
    if (now - last < FRAME_TIME) return ask();
    // A hidden window skips frames. The scene continues where it was.
    const passed = Math.min(50, now - last);
    last = now;
    speed = Math.max(0, Math.min(1, speed + (focused ? passed : -passed) / EASE_TIME));
    if (speed) step(passed * speed);
    if (!on || (!focused && !speed)) return;
    // Two frames close together show a fast screen. After a late timer it has to show that again.
    fast = gap < FRAME_TIME / 2 || (fast && gap < 2 * FRAME_TIME);
    if (fast) timer = setTimeout(ask, Math.max(0, FRAME_TIME - TIMER_SPARE - (performance.now() - now)));
    else ask();
  }
  function ask() {
    timer = 0;
    frame ||= requestAnimationFrame(tick);
  }
  function wake() {
    if (on && !frame && !timer) ask();
  }
  function sleep() {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    frame = timer = 0;
  }
  const focus = () => {
    focused = true;
    wake();
  };
  const blur = () => { focused = false; };
  if (rests) {
    window.addEventListener("focus", focus);
    window.addEventListener("blur", blur);
  }
  if (focused) wake();
  return {
    /** Stops at once and starts at once, for a pause button. */
    run(value) {
      on = value;
      if (on) wake();
      else sleep();
    },
    end() {
      on = false;
      sleep();
      window.removeEventListener("focus", focus);
      window.removeEventListener("blur", blur);
    },
  };
}

/**
 * Puts one scene in `host`, without the demonstration. Without WebGL it adds nothing, so the page
 * shows its own picture. Returns a function that removes the scene.
 * @param {HTMLElement} host
 * @param {{ folder: string, name: string, moving: boolean, rests?: boolean }} options
 * `rests` stops the movement while another window is in use.
 */
export function startBackdrop(host, { folder, name, moving, rests = false }) {
  const canvas = element("canvas", "canvas");
  const painter = createPainter(canvas);
  if (!painter) return () => {};
  host.append(canvas);
  let scene, clock = 0, width = 0, height = 0;

  function draw() {
    if (!scene || !width) return;
    const side = { scene, view: viewOf(name, width, height) };
    const pan = [Math.sin(clock / 5200) * .008, Math.sin(clock / 7100) * .005];
    painter.draw({ from: side, to: side, change: 1, time: clock / 1000, pan, accent: [1, 1, 1] });
    canvas.dataset.ready = "";
  }
  // The settings hide the chat, and then there is no size and nothing to draw.
  const resize = new ResizeObserver(([{ contentRect }]) => {
    ({ width, height } = contentRect);
    if (!width || !height) return void (width = 0);
    canvas.width = Math.round(width);
    canvas.height = Math.round(height);
    draw();
  });
  resize.observe(host);
  pictureOf(folder, name).then((loaded) => {
    scene = loaded;
    draw();
  }, () => {});
  const movement = moving && animate((passed) => {
    clock += passed;
    draw();
  }, rests);

  return function stop() {
    if (movement) movement.end();
    resize.disconnect();
    painter.end();
    canvas.remove();
  };
}

/**
 * Fills `host` with the moving scene.
 * @param {HTMLElement} host
 * @param {{ folder: string, t?: (text: string, values?: Record<string, unknown>) => string, first?: string, onScene?: (name: string) => void, onUse?: (name: string) => void, rests?: boolean }} options
 * `rests` stops the movement while another window is in use.
 * `onScene` hears about every scene shown. `onUse` adds a button that picks the scene as the theme.
 */
export function startScenery(host, { folder, t = (text) => text, first = "meadow", onScene = () => {}, onUse, rests = false }) {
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
  let current, previous, changedAt = 0, clock = 0, movement, turn = 0;
  let paused = false, ended = false, width = 1, height = 1, accent = [1, 1, 1];
  let lean = [0, 0], aim = [0, 0], pan = [0, 0];
  /** Waits measured in scene time, so a pause also stops the demonstration. */
  let waits = [];
  const wait = (time) => new Promise((resolve) => waits.push([clock + time, resolve]));

  function load(name) {
    if (!images.has(name)) images.set(name, pictureOf(folder, name));
    return images.get(name);
  }

  const view = (name) => viewOf(name, width, height);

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

  function move(passed) {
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
    movement?.run(!paused);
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
  if (!still) movement = animate(move, rests);
  void play(sceneNames.includes(first) ? first : "meadow");

  return function stop() {
    ended = true;
    turn++;
    movement?.end();
    resize.disconnect();
    window.removeEventListener("pointermove", follow);
    painter?.end();
    painter = null;
    host.replaceChildren();
  };
}
