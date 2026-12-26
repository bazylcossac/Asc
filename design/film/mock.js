// Stands in for the Rust side of Asc Desktop. The film tells it what the model says.
(() => {
  const query = new URLSearchParams(location.search);
  const film = parent.FILM.cases[query.get("case")];
  const store = new Map(Object.entries({ welcomed: "1", theme: "meadow", provider: "claude", suggestions: "on", shots: "closed",
    "choice:claude": '{"model":"opus","effort":"medium"}', "choice:codex": '{"model":"gpt","effort":"medium"}', language: "en", access: "chat", ...film.storage }));
  Object.defineProperty(window, "localStorage", { value: { getItem: (k) => store.has(k) ? store.get(k) : null, setItem: (k, v) => void store.set(k, String(v)), removeItem: (k) => void store.delete(k) } });
  Object.defineProperty(screen, "availHeight", { value: film.avail || 900 });
  const listeners = {};
  const emit = (name, payload) => { for (const run of listeners[name] || []) run({ payload }); };
  const changed = () => emit("asc:conversations-changed");
  const seconds = () => Date.now() / 1000;
  const conversations = film.conversations || [];
  const messages = film.messages || {};
  const running = film.running || [];
  const ends = new Map();
  let capture = null;
  const run = (id) => running.find(({ thread }) => thread === id);
  const efforts = ["low", "medium", "high", "xhigh"];
  const soon = seconds();
  const status = {
    claude: { state: "connected", plan: "max", version: "2.1", email: "", models: [{ id: "opus", name: "Opus 5.6", efforts, defaultEffort: "medium", isDefault: true }, { id: "sonnet", name: "Sonnet 5.6", efforts, defaultEffort: "medium" }, { id: "haiku", name: "Haiku 5.5", efforts: [] }], limits: [{ label: "Session", usedPercent: 24, resetsAt: soon + 9000, windowMinutes: 300 }] },
    codex: { state: "connected", plan: "plus", version: "1.0", email: "", models: [{ id: "gpt", name: "GPT-5.6", efforts, defaultEffort: "medium", isDefault: true }], limits: [] },
  };
  const commands = {
    snapshot: ({ thread }) => structuredClone({ data: { settings: { shortcut: "CommandOrControl+Shift+9", holdDelay: 1000, nextCapture: "window", appIcon: store.get("lastIcon") || "meadow", synced: { values: {} } }, conversations, usage: {} },
      messages: messages[thread] || [], running, canAct: true, glass: false, canHold: true, autostart: true, version: "0.8.0", screens: [] }),
    read_thread: ({ id }) => structuredClone(messages[id] || []),
    search_threads: () => [],
    read_image: ({ id }) => parent.FILM.shots[id],
    provider_status: ({ provider }) => status[provider],
    asc_account: () => ({ state: "connected", email: "ada@example.com" }),
    asc_sign_in_methods: () => ["google"], install_command: () => "", update_status: () => ({ state: "current" }), dictation_languages: () => [],
    suggest_questions: () => new Promise((resolve) => setTimeout(() => resolve(film.suggestions || []), 60)),
    take_capture: () => { const taken = capture; capture = null; return taken; },
    overlay_requested: () => !!film.requested,
    send_message({ conversationId: id, request }) {
      if (!conversations.some((thread) => thread.id === id)) conversations.push({ id, provider: request.provider, title: film.title, updatedAt: seconds(), images: [film.shot].filter(Boolean), imageCount: film.shot ? 1 : 0, first: request.text, pinned: false, access: request.access || "chat", model: request.model, effort: request.effort, snoozedUntil: null, failed: false });
      (messages[id] ||= []).push({ role: "user", text: request.text, imageIds: messages[id].length ? [] : [film.shot].filter(Boolean) });
      running.push({ thread: id, text: "", question: null, answered: [], steps: [] });
      window.film.thread = id;
      changed();
      return new Promise((resolve) => ends.set(id, resolve));
    },
    answer_question({ answers }) {
      const live = running.find(({ question }) => question);
      const [asked] = live.question.questions;
      live.answered.push({ question: asked.question, answer: asked.approval ? "Allowed" : answers[0][0] });
      live.question = null;
      changed();
    },
  };
  /** The film plays the model through this. */
  window.film = {
    emit, changed,
    capture(id) { capture = { image: parent.FILM.shots[id], add: false }; emit("asc:capture-ready"); },
    say(text, time, id = window.film.thread) {
      const parts = text.match(/\s*(?:\*\*[^*]+\*\*\S*|\S+)/g);
      parts.forEach((part, index) => setTimeout(() => { run(id).text += part; emit("asc:delta", { conversationId: id, text: part }); }, time * index / parts.length));
    },
    ask(question, id = window.film.thread) { run(id).question = { id: crypto.randomUUID(), questions: [{ header: "", options: [], multiSelect: false, secret: false, ...question }] }; changed(); },
    step(index, step, id = window.film.thread) { run(id).steps[index] = step; emit("asc:step", { conversationId: id, index, step }); },
    end(usage = {}, id = window.film.thread) {
      const live = run(id);
      running.splice(running.indexOf(live), 1);
      messages[id].push({ role: "assistant", text: live.text, model: "opus", answers: live.answered, steps: live.steps, usage: { durationMs: 3400, inputTokens: 2600, cachedTokens: 0, outputTokens: 310, costUsd: .02, ...usage } });
      changed();
      ends.get(id)?.();
    },
    theme(name) { emit("asc:settings", { theme: name }); },
  };
  const appWindow = new Proxy({ label: query.get("label") || "main" }, { get: (own, key) => key in own ? own[key] : key === "then" ? undefined : async () => false });
  window.__TAURI__ = {
    core: { invoke: async (name, args) => (await commands[name]?.(args || {})) ?? null },
    event: { listen: async (name, run) => { (listeners[name] ||= []).push(run); return () => {}; } },
    window: { getCurrentWindow: () => appWindow }, webview: { getCurrentWebview: () => appWindow },
  };
  const style = document.createElement("style");
  style.textContent = "* { caret-color: transparent !important; } ::-webkit-scrollbar { display: none; }";
  document.addEventListener("DOMContentLoaded", () => document.head.append(style));
})();
