// The song and the sounds of the film, made from nothing but maths. 112.5 beats a minute, A major.
import fs from "node:fs"; import { dir } from "./lib.mjs";
const RATE = 48000, BEAT = 60 / 112.5, BEATS = 72, LENGTH = Math.ceil(BEATS * BEAT * RATE);
const sfx = JSON.parse(fs.readFileSync(dir + "/sfx.json"));
let seed = 7; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647; const noise = () => random() * 2 - 1;
const hz = (note) => 440 * 2 ** ((note - 69) / 12), TAU = Math.PI * 2;
const bus = () => [new Float32Array(LENGTH + RATE * 4), new Float32Array(LENGTH + RATE * 4)];
const drums = bus(), music = bus(), bass = bus(), room = bus(), echo = bus(), effects = bus();
/** Adds a sound made by `voice(seconds, index)` to a bus. */
function play(target, beat, seconds, voice, { gain = 1, pan = 0, send = 0, delay = 0 } = {}) {
  const start = Math.round(beat * BEAT * RATE), count = Math.round(seconds * RATE);
  const left = Math.cos((pan + 1) * Math.PI / 4) * 1.414 * gain, right = Math.sin((pan + 1) * Math.PI / 4) * 1.414 * gain;
  for (let i = 0; i < count; i++) {
    const at = start + i; if (at < 0 || at >= target[0].length) continue;
    const value = voice(i / RATE, i) * Math.min(1, (count - i) / 240);
    target[0][at] += value * left; target[1][at] += value * right;
    if (send) { room[0][at] += value * left * send; room[1][at] += value * right * send; }
    if (delay) { echo[0][at] += value * left * delay; echo[1][at] += value * right * delay; }
  }
}
/** A state variable filter: low, band and high at once. */
function filter() { let low = 0, band = 0; return (input, cutoff, q = .7) => { const f = 2 * Math.sin(Math.PI * Math.min(cutoff, 7600) / RATE / 1); let high = 0; for (let k = 0; k < 2; k++) { low += f * .5 * band; high = input - low - band / q; band += f * .5 * high; } return { low, band, high }; }; }
const saw = (phase) => { const t = phase % 1; return 2 * t - 1; };
const swing = (sixteenth) => sixteenth / 4 + (sixteenth % 2 ? .035 : 0);

// ---------- Instruments ----------
const kick = (beat, gain = 1) => { play(drums, beat, .34, (t) => Math.sin(TAU * (47 * t + 5.6 * (1 - Math.exp(-t * 30)) / 1.35)) * Math.exp(-t * 9.5) + noise() * Math.exp(-t * 420) * .22, { gain: .78 * gain }); if (gain > .6) ducks.push([beat, gain]); };
const ducks = [];
const clap = (beat, gain = 1) => { const f = filter(); play(drums, beat, .26, (t) => { const bursts = [0, .011, .023].reduce((sum, at) => sum + (t >= at ? Math.exp(-(t - at) * (at === .023 ? 21 : 190)) : 0), 0); return f(noise() * bursts, 1750, 1.3).band * 1.1; }, { gain: .34 * gain, send: .28 }); };
const hat = (beat, gain = 1, long = 26, pan = .18) => { const f = filter(); play(drums, beat, long < 20 ? .24 : .07, (t) => f(noise(), 7600, .8).high * Math.exp(-t * (long < 20 ? 17 : 75)), { gain: .2 * gain, pan }); };
const shaker = (beat, gain = 1) => { const f = filter(); play(drums, beat, .07, (t) => f(noise(), 6200, 1.6).band * Math.sin(Math.min(1, t / .02) * Math.PI / 2) * Math.exp(-t * 48), { gain: .16 * gain, pan: -.3 }); };
const snap = (beat, gain = 1) => { const f = filter(); play(drums, beat, .12, (t) => f(noise(), 2600, 5).band * Math.exp(-t * 60), { gain: .34 * gain, send: .4, pan: -.12 }); };
const crash = (beat, gain = 1) => { const f = filter(); play(drums, beat, 2.4, (t) => f(noise(), 6000, .7).high * Math.exp(-t * 1.9), { gain: .13 * gain, send: .3 }); };
const low = (beat, length, note, gain = 1, bright = 1) => { const f = filter(), f0 = hz(note); play(bass, beat, length * BEAT, (t) => { const edge = Math.min(1, t / .006) * Math.exp(-t * 1.6); return (f(saw(f0 * t) * .6 + saw(f0 * 1.004 * t + .3) * .4, 130 + 780 * bright * Math.exp(-t * 11), 1.1).low * .62 + Math.sin(TAU * f0 * t) * .6) * edge; }, { gain: .42 * gain }); };
/** An electric piano. */
const keys = (beat, length, notes, gain = 1, { soft = 1, target = music, send = .28, delay = 0 } = {}) => notes.forEach((note, index) => { const f0 = hz(note), late = index * .012; play(target, beat + late, length * BEAT + .5, (t) => { const held = t > length * BEAT ? Math.exp(-(t - length * BEAT) * 9) : 1; const body = Math.sin(TAU * f0 * t + (1.35 * soft * Math.exp(-t * 3.4) + .22) * Math.sin(TAU * f0 * t)); const tine = Math.sin(TAU * f0 * 7 * t) * Math.exp(-t * 26) * .13 * soft; return (body * Math.exp(-t * 1.25) + tine) * Math.min(1, t / .003) * held; }, { gain: .115 * gain, pan: (index / Math.max(1, notes.length - 1) - .5) * .7, send, delay }); });
const pluck = (beat, note, gain = 1, bright = 1, pan = 0) => { const f = filter(), f0 = hz(note); play(music, beat, .5, (t) => f(saw(f0 * t) * .5 + saw(f0 * 1.006 * t + .4) * .5, f0 * 1.2 + 3600 * bright * Math.exp(-t * 15), 1.6).low * Math.exp(-t * 7.5) * Math.min(1, t / .002), { gain: .13 * gain, pan, send: .2, delay: .42 }); };
const bell = (beat, note, gain = 1, pan = 0, target = music) => { const f0 = hz(note); play(target, beat, 1.8, (t) => (Math.sin(TAU * f0 * t + 1.8 * Math.exp(-t * 6) * Math.sin(TAU * f0 * 3.5 * t)) * Math.exp(-t * 3.2)) * Math.min(1, t / .002), { gain: .1 * gain, pan, send: .5, delay: .3 }); };
const pad = (beat, length, notes, gain = 1, from = 500, until = 900) => notes.forEach((note, index) => [-1, 1].forEach((side) => { const f = filter(), f0 = hz(note) * (1 + side * .0035), seconds = length * BEAT; const offs = [random(), random(), random()]; play(music, beat, seconds + .9, (t) => { const value = saw(f0 * t + offs[0]) + saw(f0 * 1.0052 * t + offs[1]) + saw(f0 * .9951 * t + offs[2]); const shape = Math.min(1, t / .45) * (t > seconds ? Math.max(0, 1 - (t - seconds) / .9) : 1); return f(value, from + (until - from) * Math.min(1, t / seconds), .8).low * shape; }, { gain: .021 * gain, pan: side * (.4 + index * .12), send: .35 }); }));
const sweep = (beat, seconds, gain = 1, { from = 400, until = 6500, pan = 0, curve = 2, target = effects, fall = false } = {}) => { const f = filter(); play(target, beat, seconds, (t) => { const p = t / seconds; return f(noise(), from * (until / from) ** p, 2.2).band * (fall ? Math.sin(Math.PI * Math.min(1, p * 1.06)) ** 1.6 : p ** curve); }, { gain, pan, send: .25 }); };
const boom = (beat, gain = 1) => play(effects, beat, 1.8, (t) => Math.sin(TAU * (36 * t + 3.4 * (1 - Math.exp(-t * 11)))) * Math.exp(-t * 2.5) + noise() * Math.exp(-t * 60) * .12, { gain: .5 * gain, send: .2 });

// ---------- Song ----------
// Dmaj9, E6/9, F#m9, C#m7 and, when it opens up, Dmaj9, A/C#, Bm9, E.
const A = [[38, [54, 57, 61, 64]], [40, [56, 59, 61, 66]], [42, [57, 61, 64, 68]], [37, [56, 59, 64, 68]]];
const B = [[38, [54, 57, 61, 66]], [37, [57, 61, 64, 69]], [35, [57, 61, 62, 66]], [40, [56, 59, 62, 66]]];
const chordAt = (beat) => (beat >= 32 && beat < 56 || beat >= 64 ? B : A)[Math.floor(beat / 4) % 4];
const bars = (from, until, run) => { for (let beat = from; beat < until; beat += 4) run(beat, ...chordAt(beat)); };
const steps = (from, until, run) => { for (let step = Math.round(from * 4); step < until * 4; step++) run(swing(step), step % 16, step); };

// Stuck. Quiet, with one hit for every window.
bars(0, 8, (beat, root, notes) => { pad(beat, 4, notes, 1.25, 260, 900); low(beat, 3.6, root, .55, .1); });
steps(0, 7, (beat, step) => { const [, notes] = chordAt(beat); if ([0, 3, 6, 10, 13].includes(step)) pluck(beat, notes[[0, 2, 1, 3, 2][[0, 3, 6, 10, 13].indexOf(step)]] + 12, .55, .12 + beat * .05, step % 2 ? .35 : -.35); });
for (let hit = 2; hit < 7; hit++) { kick(hit - .1, .5 + hit * .03); snap(hit + .4, .4 + hit * .06); }
// Holding the key. Everything stops and climbs.
pad(8, 3.4, [52, 59, 64, 68], 1.2, 220, 2600); low(9, 2.4, 28, .6, .1);
for (let step = 0; step < 10; step++) hat(9 + step * .25, .3 + step * .06, 26, step % 2 ? .4 : -.4);

/** The beat. `full` goes from 0 to 1. */
function groove(from, until, full, { lead = false, claps = true, bright = 1 } = {}) {
  for (let beat = from; beat < until; beat++) { kick(beat); if (claps && beat % 2) clap(beat, .85 + full * .15); hat(beat + .5, .85, 12, .15); }
  steps(from, until, (beat, step, count) => {
    const [root, notes] = chordAt(beat);
    shaker(beat, (step % 4 === 2 ? 1 : .5) * (.45 + full * .55));
    if (step % 4 === 1 && full > .5) hat(beat, .38, 26, -.3);
    const line = { 0: [.7, 0], 3: [.45, 0], 6: [.6, 12], 8: [.4, 0], 10: [.5, 0], 11: [.35, 7], 14: [.55, 12] }[step];
    if (line) low(beat, line[0], root + line[1], line[1] ? .72 : 1, bright);
    const stab = { 0: 1.1, 3: .45, 6: .9, 11: .5, 14: .4 }[step];
    if (stab) keys(beat, stab, notes, step === 0 ? 1.05 : .8, { soft: .8 + full * .4 });
    if (lead) { const run = [0, 2, 3, 1, 2, 3, 0, 3][count % 8], on = [1, 0, 1, 1, 0, 1, 1, 0][count % 8]; if (on) pluck(beat, notes[run] + 12 + (step > 11 && full > .8 ? 12 : 0), .5 + full * .3, .35 + bright * .4, count % 2 ? .45 : -.45); }
  });
  bars(from, until, (beat, root, notes) => pad(beat, Math.min(4, until - beat), notes, .5 + full * .5, 700, 1200 + full * 1500));
}
const tune = (from, list, gain = 1, voice = bell) => list.forEach(([at, note, pan = 0]) => voice(from + at, note, gain, pan));

crash(12, .9); groove(12, 24, .3); groove(24, 31, .55, { lead: true });
tune(16, [[0, 73], [.75, 76], [1.5, 78, .3], [3, 76, -.3], [4, 73], [4.75, 71], [5.5, 68, .3]], .55);
kick(31); clap(31.25, .5); clap(31.5, .7); clap(31.75, .9);
crash(32); groove(32, 39, .9, { lead: true });
tune(32, [[0, 78], [.75, 81, .3], [1.5, 80, -.3], [2.5, 76], [4, 76], [4.75, 73, .3], [5.5, 69, -.3]], .6);
// The new window. Lighter, then no drums at all for the calm landscape.
groove(40, 45, .2, { claps: false, bright: .45 }); crash(40, .6);
bars(44, 50, (beat, root, notes) => { pad(beat, Math.min(4, 50 - beat), notes, .8, 700, 1900); low(beat + (beat === 44 ? 1 : 0), 3, root, .6, .08); });
tune(45.5, [[0, 81], [.75, 78], [1.5, 76, .2], [2.5, 73, -.2], [3, 74], [3.75, 76, .3], [4.1, 78]], .8, (beat, note, gain, pan) => { keys(beat, 1.6, [note], 1.7 * gain, { soft: 1.2, send: .7, delay: .35 }); bell(beat, note + 12, .22, pan); });
sweep(48, 2 * BEAT, .34, { from: 300, until: 7000, curve: 2.4 }); for (let step = 0; step < 8; step++) snap(49 + step / 8, .15 + step * .07);
// Ten themes.
crash(50, 1.1); boom(50, .8); groove(50, 56, 1, { lead: true, bright: 1.25 });
tune(50, [[0, 85], [.75, 83, .3], [1.5, 81, -.3], [2, 78], [2.75, 81, .3], [3.5, 80, -.3], [4, 81], [4.75, 83, .3], [5.5, 85, -.3]], .62);
crash(56, .7); groove(56, 60, .45, { bright: .8 }); groove(60, 63, .9, { lead: true });
tune(56, [[0, 76], [.75, 78, .3], [1.5, 80, -.3], [3, 81], [4, 80], [4.75, 76, .3], [5.5, 73, -.3]], .6);
clap(62.5, .6); clap(62.75, .8);
// Asc.
crash(64, 1.3); boom(64, 1.2); kick(64, 1);
pad(64, 5.4, [45, 57, 61, 64, 71], .9, 1900, 380); low(64, 5.5, 33, .95, .4); keys(64, 5, [57, 61, 64, 68, 71], 1.4, { send: .6 });
tune(64.6, [[0, 73], [.75, 76, .3], [1.5, 80, -.3], [2.25, 81], [3.4, 85, .2], [5, 81, -.2]], .8, (beat, note, gain, pan) => { keys(beat, 2, [note], 1.4 * gain, { soft: 1.1, send: .7, delay: .3 }); bell(beat, note + 12, .2, pan); });

// ---------- Sounds of the film ----------
const scale = [69, 73, 76, 81, 83, 85];
const blip = (beat, from, until, seconds, gain, pan = 0) => { let phase = 0; play(effects, beat, seconds, (t) => { phase += (from + (until - from) * Math.min(1, t / seconds * 2)) / RATE; return Math.sin(TAU * phase) * Math.exp(-t * 5 / seconds) * Math.min(1, t / .002); }, { gain, pan, send: .2 }); };
const click = (beat, tone, gain, pan = 0) => { const f = filter(); play(effects, beat, .05, (t) => f(noise() * Math.exp(-t * 500), tone, 3).band + Math.sin(TAU * tone * .32 * t) * Math.exp(-t * 130) * .5, { gain, pan, send: .06 }); };
for (const { beat, name, note = 0, pan = 0, length = 1 } of sfx) {
  if (beat < 0) continue;
  const chime = (list, gain) => list.forEach((tone, index) => bell(beat + index * .16, tone, gain, index * .3 - .15, effects));
  ({
    tap: () => click(beat, 2300, .5), type: () => click(beat, 3100 + random() * 1500, .1 + random() * .05, random() * .4 - .2),
    key: () => { click(beat, 900, .9); blip(beat, 170, 70, .16, .5); }, shutter: () => { click(beat, 3400, .7); click(beat + .11, 2100, .6); boom(beat, .45); },
    snap: () => { click(beat, 3600, .55); click(beat + .09, 2400, .45); }, drag: () => sweep(beat, length * BEAT, .07, { from: 700, until: 2400, fall: true }),
    hold: () => { let phase = 0; play(effects, beat, length * BEAT, (t) => { const p = t / (length * BEAT); phase += hz(52 + 24 * p * p) / RATE; return Math.sin(TAU * phase + Math.sin(TAU * phase * 2) * p) * p ** 1.5; }, { gain: .13, send: .5 }); sweep(beat, length * BEAT, .22, { from: 250, until: 6000 }); },
    swipe: () => sweep(beat - .25, .3, .3, { from: 500, until: 3800, pan, fall: true }), whoosh: () => sweep(beat - .15, .55, .3, { from: 300, until: 2600, fall: true }),
    rise: () => sweep(beat, length * BEAT, .34, { from: 250, until: 7000, curve: 2.6 }),
    pop: () => { blip(beat, hz(scale[note] - 12), hz(scale[note]), .16, .24, pan); }, fold: () => blip(beat, hz(scale[4 - note]), hz(scale[4 - note] - 12), .15, .22, note % 2 ? .4 : -.4),
    soft: () => blip(beat, hz(scale[2 + note]), hz(scale[2 + note]), .12, .1), write: () => { for (let at = 0; at < length; at += .11) click(beat + at + random() * .04, 4200, .035 + random() * .03, random() - .5); },
    ask: () => chime([76, 81], .55), right: () => chime([76, 81, 85], .7), done: () => chime([81], .4),
    theme: () => { sweep(beat - .12, .22, .2, { from: 900, until: 5000, fall: true }); chime([scale[note]], .5); },
  })[name]?.();
}

// ---------- Mixing ----------
/** Everything but the drums makes room for the kick. */
const duck = new Float32Array(LENGTH + RATE * 4).fill(1);
for (const [beat, gain] of ducks) { const start = Math.round(beat * BEAT * RATE), count = Math.round(.3 * RATE); for (let i = 0; i < count; i++) if (start + i < duck.length) duck[start + i] = Math.min(duck[start + i], 1 - .55 * gain * (1 - i / count) ** 1.7); }
// Echoes jump between the sides every three sixteenths.
{ const gap = Math.round(.75 * BEAT * RATE); let damp = [0, 0]; for (let i = gap; i < echo[0].length; i++) { const [l, r] = [echo[1][i - gap] * .42, echo[0][i - gap] * .42]; damp = [damp[0] + (l - damp[0]) * .35, damp[1] + (r - damp[1]) * .35]; echo[0][i] += damp[0]; echo[1][i] += damp[1]; } }
for (const side of [0, 1]) for (let i = 0; i < room[0].length; i++) room[side][i] += echo[side][i] * .3;
/** A room of combs and allpasses. */
function reverb(input, shift) {
  const out = new Float32Array(input.length);
  for (const size of [1557, 1617, 1491, 1422, 1277, 1356, 1188, 1116]) { const line = new Float32Array(size + shift); let at = 0, damp = 0; for (let i = 0; i < input.length; i++) { const value = line[at]; damp = value * .72 + damp * .28; line[at] = input[i] + damp * .86; out[i] += value * .125; at = (at + 1) % line.length; } }
  for (const size of [556, 441, 341, 225]) { const line = new Float32Array(size + shift); let at = 0; for (let i = 0; i < out.length; i++) { const value = line[at]; line[at] = out[i] + value * .5; out[i] = value - out[i] * .5; at = (at + 1) % line.length; } }
  return out;
}
const wet = [reverb(room[0], 0), reverb(room[1], 23)];
const pcm = Buffer.alloc(LENGTH * 8); let peak = 0;
for (const side of [0, 1]) {
  let rumble = 0, last = 0;
  for (let i = 0; i < LENGTH; i++) {
    const mix = drums[side][i] * 1.05 + bass[side][i] * duck[i] + (music[side][i] * 1.6 + echo[side][i] * .5) * (.25 + .75 * duck[i]) + wet[side][i] * .62 * (.4 + .6 * duck[i]) + effects[side][i] * .8;
    rumble += (mix - rumble) * .0032; // Nothing below 25 Hz.
    const left = (LENGTH - i) / RATE, fade = Math.min(1, left / 1.6), value = Math.tanh((mix - rumble) * .8) * fade * fade;
    last = value; peak = Math.max(peak, Math.abs(value)); pcm.writeFloatLE(value, (i * 2 + side) * 4);
  }
}
fs.writeFileSync(dir + "/music.f32", pcm); console.log("peak", peak.toFixed(2));
