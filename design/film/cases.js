const now = new Date(2026, 11, 26, 16, 42).getTime() / 1000, hour = 3600, day = 24 * hour;
const thread = (id, title, shot, ago, more = {}) => ({ id, provider: "claude", title, updatedAt: now - ago, images: shot ? [shot] : [], imageCount: shot ? 1 : 0, first: "", pinned: false, access: "chat", model: more.provider === "codex" ? "gpt" : "opus", effort: "medium", snoozedUntil: null, failed: false, ...more });
const usage = { durationMs: 3400, inputTokens: 2700, cachedTokens: 0, outputTokens: 410, costUsd: .02 };
export const CASES = {
  calc: { avail: 634, shot: "graph", title: "What a derivative is", suggestions: ["Explain this in simple words", "What does h → 0 mean?", "Where would I use this?"] },
  market: { avail: 610, shot: "market", title: "The price where both sides agree", storage: { theme: "aurora" } },
  error: { avail: 610, shot: "code", title: "Fix the cart error", storage: { theme: "aurora", provider: "codex" } },
  train: { avail: 610, shot: "trains", title: "Train to Sevilla", storage: { theme: "aurora" } },
  circuit: { avail: 610, shot: "circuit", title: "Current in a circuit", storage: { theme: "aurora", provider: "codex" } },
  act: { avail: 634, shot: "code", title: "Fix the cart error", storage: { theme: "sunset", access: "ask" } },
  page: {},
  main: {
    storage: { chatScenery: "on", chatMotion: "on", glassInput: "on", sidebarWidth: "270" },
    conversations: [
      thread("t1", "Supply and demand", "market", 2 * hour, { pinned: true, first: "What does the crossing mean?" }),
      thread("t2", "What a derivative is", "graph", 240, { first: "Explain this in simple words", imageCount: 1 }),
      thread("t3", "Fix the cart error", "code", 600, { provider: "codex", first: "How do I fix this?", images: ["code", "invoice"], imageCount: 2 }),
      thread("t4", "Train to Sevilla", "trains", 1500, { first: "What does it say about my train to Sevilla?" }),
      thread("t5", "Current in a circuit", "circuit", 30, { provider: "codex", first: "Walk me through this" }),
      thread("t6", "Which line of this invoice is wrong?", "invoice", 3 * hour, { first: "Is the VAT right?", model: "sonnet" }),
      thread("t7", "How cells divide", "cells", day, { first: "Explain the four steps", images: ["cells", "page", "molecule"], imageCount: 3 }),
      thread("t8", "Caffeine, atom by atom", "molecule", day + hour, { first: "What is this molecule?" }),
      thread("t9", "What key is this in?", "music", day + 2 * hour, { provider: "codex", first: "What key is this in?" }),
      thread("t10", "Essay outline", null, 3 * day, { first: "Help me outline an essay" }),
    ],
    messages: { t1: [
      { role: "user", text: "What does the crossing mean?", imageIds: ["market"] },
      { role: "assistant", model: "opus", usage, text: "**The market price.** At this point both sides agree.\n\n| | Buyers | Cafés |\n|---|---|---|\n| Price | €5.00 | €5.00 |\n| Cups per day | 40 | 40 |\n\nAbove €5.00 cups stay unsold. Below it, some people leave without coffee." },
    ] },
    running: [{ thread: "t5", text: "", question: null, answered: [], steps: [] }],
  },
};
