import { describe, expect, test } from "bun:test";
import { longestLimit, resetOf } from "../../desktop/ui/resets.js";

const now = 1_798_000_000;
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
const limit = (label: string, usedPercent: number, resetsAt: unknown) => ({ label, usedPercent, resetsAt });

describe("limits that keep a thread waiting", () => {
  test("have a time from both providers", () => {
    expect(resetOf({ resetsAt: now })).toBe(now);
    expect(resetOf({ resetsAt: iso(now) })).toBe(now);
    for (const resetsAt of [null, "", "soon", 0]) expect(resetOf({ resetsAt })).toBeNull();
  });

  test("the latest reset that blocks the model counts", () => {
    const session = limit("5 hours", 100, iso(now + 60));
    const weekly = limit("Weekly", 100, iso(now + 900));
    const fable = limit("Weekly · Fable", 100, iso(now + 5000));
    const all = [session, weekly, fable];
    expect(longestLimit("claude", all, ["opus", "claude-opus-5-6"], now)).toBe(weekly);
    expect(longestLimit("claude", all, ["fable", undefined], now)).toBe(fable);
    expect(longestLimit("claude", [fable], ["opus"], now)).toBeUndefined();
    expect(longestLimit("claude", [fable], [undefined], now)).toBeUndefined();
  });

  test("only a used up limit with a reset ahead", () => {
    const names = ["gpt-6-sol"];
    for (const other of [limit("5 hours", 99, now + 60), limit("5 hours", 100, now), limit("5 hours", 100, null)])
      expect(longestLimit("codex", [other], names, now)).toBeUndefined();
  });

  test("a Codex model with its own limit does not wait for the general one", () => {
    const weekly = limit("Weekly", 100, now + 900);
    const own = limit("5 hours · GPT-6-Spark", 100, now + 60);
    expect(longestLimit("codex", [weekly, own], ["gpt-6-spark"], now)).toBe(own);
    expect(longestLimit("codex", [weekly, { ...own, usedPercent: 10 }], ["gpt-6-spark"], now)).toBeUndefined();
    expect(longestLimit("codex", [weekly, own], ["gpt-6-sol"], now)).toBe(weekly);
  });
});
