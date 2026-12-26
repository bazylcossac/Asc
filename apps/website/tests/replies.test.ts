import { describe, expect, test } from "bun:test";
import { mergeSteps, takeReplies } from "../../desktop/ui/replies.js";

const step = (detail: string, outcome = "done") => ({ action: "command", detail, outcome });
const running = (thread: string, more: object = {}) => ({ thread, text: "", question: null, answered: [], steps: [], ...more });
const question = { id: "q", questions: [] };

describe("replies in the chat window", () => {
  test("run side by side, each with its own question", () => {
    const replies = new Map();
    takeReplies(replies, { running: [running("a", { text: "one" }), running("b", { text: "two", question })] });
    expect(replies.get("a")).toMatchObject({ text: "one", question: null });
    expect(replies.get("b")).toMatchObject({ text: "two", question });
    takeReplies(replies, { running: [running("b", { text: "two" })] });
    expect([...replies.keys()]).toEqual(["b"]);
    expect(replies.get("b").question).toBeNull();
  });

  test("keep the text that arrived after the snapshot was made", () => {
    const replies = new Map([["a", { id: "a", text: "longer text" }]]);
    takeReplies(replies, { running: [running("a", { text: "longer" })] });
    expect(replies.get("a")!.text).toBe("longer text");
  });

  test("one that was just sent is not running yet, and stays", () => {
    const replies = new Map([["a", { id: "a", text: "", sending: true }]]);
    takeReplies(replies, { running: [] });
    expect(replies.has("a")).toBe(true);
  });

  test("an older Asc reports a single one", () => {
    const replies = new Map();
    takeReplies(replies, { runningThread: "a", runningText: "Hi", question, answered: [{ question: "?", answer: "!" }] });
    expect(replies.get("a")).toEqual({ id: "a", text: "Hi", question, answered: [{ question: "?", answer: "!" }], steps: [] });
    takeReplies(replies, { runningThread: null, runningText: "", question: null, answered: [] });
    expect(replies.size).toBe(0);
  });
});

describe("what the model did", () => {
  test("a late snapshot does not undo what is already known", () => {
    const known = [step("ls"), step("make", "failed"), step("sleep", "running")];
    expect(mergeSteps(known, [step("ls"), step("make", "running")])).toEqual(known);
  });

  test("a snapshot fills in what this page missed", () => {
    const fresh = [step("ls"), step("make"), step("sleep", "running")];
    expect(mergeSteps([step("ls", "running")], fresh)).toEqual(fresh);
    expect(mergeSteps(undefined, undefined)).toEqual([]);
  });
});
