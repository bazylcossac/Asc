import { describe, expect, test } from "bun:test";
import { joinMessages, splitQuote, withQuote } from "../../desktop/ui/quote.js";
import { mergeSteps, takeReplies, withEdit } from "../../desktop/ui/replies.js";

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

  test("say in the middle of a reply that Auto is off", () => {
    const replies = new Map();
    takeReplies(replies, { running: [running("a")] });
    expect(replies.get("a").notice).toBeUndefined();
    takeReplies(replies, { running: [running("a", { notice: "model" })] });
    expect(replies.get("a").notice).toBe("model");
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

  test("the reply to a queued message starts empty", () => {
    const replies = new Map();
    const run = (id: string, text: string) => ({ running: [running("a", { run: id, text })] });
    takeReplies(replies, run("1", "one"));
    const first = replies.get("a");
    first.text = "one and more";
    takeReplies(replies, run("1", "one"));
    expect(replies.get("a")).toBe(first);
    expect(first.text).toBe("one and more");
    takeReplies(replies, run("2", ""));
    expect(replies.get("a")).toMatchObject({ run: "2", text: "" });
  });

  test("one that was just sent takes the name of its turn", () => {
    const live = { id: "a", text: "Hi", sending: true };
    const replies = new Map([["a", live]]);
    takeReplies(replies, { running: [running("a", { run: "1" })] });
    expect(replies.get("a")).toBe(live);
    expect(live).toMatchObject({ run: "1", text: "Hi", sending: true });
  });

  test("an edited question covers what comes after it until the model takes it", () => {
    const messages = [{ text: "one" }, { text: "1" }, { text: "two" }, { text: "2" }];
    const edit = { index: 2, question: { text: "three" } };
    const replies = new Map();
    takeReplies(replies, { running: [running("a", { edit })] });
    expect(withEdit(messages, replies.get("a").edit)).toEqual([{ text: "one" }, { text: "1" }, { text: "three" }]);
    // Refused, so the old messages are back.
    takeReplies(replies, { running: [] });
    expect(withEdit(messages, replies.get("a")?.edit)).toBe(messages);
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

describe("a message that comes back to the message field", () => {
  const message = (text: string, more: object = {}) => ({ text, quote: "", images: [] as string[], ...more });

  test("fills an empty field as it was", () => {
    const { quote, text } = splitQuote(withQuote("a part", "Why?"));
    const back = message(text, { quote, images: ["1"] });
    expect(joinMessages(back, message(""))).toEqual({ quote: "a part", text: "Why?", images: ["1"], files: [] });
  });

  test("goes before the message already there", () => {
    expect(joinMessages(message("one", { images: ["1"] }), message("two", { images: ["2"] })))
      .toEqual({ quote: "", text: "one\n\ntwo", images: ["1", "2"], files: [] });
  });

  test("keeps the files of both", () => {
    const [notes, plan] = [{ id: "1", name: "notes.txt" }, { id: "2", name: "plan.pdf" }];
    const joined = joinMessages(message("", { files: [notes] }), message("two", { files: [plan] }));
    expect(joined).toEqual({ quote: "", text: "two", images: [], files: [notes, plan] });
  });

  test("keeps both quotes", () => {
    const joined = joinMessages(message("one", { quote: "first" }), message("two", { quote: "second" }));
    expect(joined).toMatchObject({ quote: "first", text: "one\n\n> second\n\ntwo" });
    const onlyNew = joinMessages(message("one"), message("two", { quote: "second" }));
    expect(onlyNew).toMatchObject({ quote: "", text: "one\n\n> second\n\ntwo" });
    const picture = joinMessages(message("", { images: ["1"] }), message("two", { quote: "second" }));
    expect(picture).toMatchObject({ quote: "second", text: "two", images: ["1"] });
  });
});
