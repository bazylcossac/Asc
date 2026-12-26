// Replaces the time of a page, so every frame of the film can be drawn as slowly as it needs.
(() => {
  const real = { timeout: window.setTimeout.bind(window), raf: window.requestAnimationFrame.bind(window) };
  const START = new Date(2026, 11, 26, 16, 42, 0).getTime();
  let now = 0;
  try { if (parent !== window) now = parent.__clock.now(); } catch {}
  let next = 1;
  const timers = new Map();
  let frames = new Map();
  window.setTimeout = (run, delay = 0, ...args) => { timers.set(next, { at: now + Math.max(0, +delay || 0), run, args }); return next++; };
  window.setInterval = (run, every = 0, ...args) => { every = Math.max(1, every); timers.set(next, { at: now + every, every, run, args }); return next++; };
  window.clearTimeout = window.clearInterval = (id) => { timers.delete(id); };
  window.requestAnimationFrame = (run) => { frames.set(next, run); return next++; };
  window.cancelAnimationFrame = (id) => { frames.delete(id); };
  performance.now = () => now;
  const RealDate = Date;
  window.Date = class extends RealDate {
    constructor(...args) { args.length ? super(...args) : super(START + now); }
    static now() { return Math.floor(START + now); }
  };
  document.hasFocus = () => true;
  for (const type of ["blur", "focus"]) window.addEventListener(type, (event) => { if (event.target === window) event.stopImmediatePropagation(); }, true);
  Element.prototype.setPointerCapture = Element.prototype.releasePointerCapture = () => {};
  const focus = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function () { focus.call(this, { preventScroll: true }); };
  document.startViewTransition = undefined;
  const settle = () => new Promise((resolve) => real.timeout(resolve, 0));
  const starts = new WeakMap(), waited = new Set();
  function animations() {
    const roots = [document, ...window.__shadows || []];
    for (const animation of new Set(roots.flatMap((root) => root.getAnimations()))) {
      if (!starts.has(animation)) { animation.pause(); starts.set(animation, now); }
      const passed = now - starts.get(animation);
      const end = animation.effect?.getComputedTiming().endTime ?? 0;
      if (Number.isFinite(+end) && passed >= +end) animation.finish();
      else animation.currentTime = passed;
    }
  }
  window.__clock = {
    real, settle, now: () => now,
    async advance(to) {
      for (;;) {
        let due;
        for (const [id, timer] of timers) if (timer.at <= to && (!due || timer.at < due[1].at)) due = [id, timer];
        if (!due) break;
        const [id, timer] = due;
        now = Math.max(now, timer.at);
        if (timer.every) timer.at += timer.every; else timers.delete(id);
        timer.run(...timer.args);
        await null;
      }
      now = to;
      await settle();
      const run = frames; frames = new Map();
      for (const step of run.values()) step(now);
      await settle();
      const waits = [...document.images].filter((image) => image.src && !image.complete && !waited.has(image.src) && image.offsetParent);
      for (const image of waits) waited.add(image.src);
      if (waits.length) await Promise.race([Promise.all(waits.map((image) => image.decode().catch(() => {}))), new Promise((r) => real.timeout(r, 400))]);
      animations();
    },
    animations,
  };
})();
