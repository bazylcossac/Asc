import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { installSmallDom, type SmallNode } from "./small-dom";

type Voice = { name: string; lang: string; localService: boolean; default: boolean };
type Words = { text: string; lang: string; voice?: Voice; onend: () => void; onerror: () => void };
type Button = SmallNode & { hidden: boolean; title: string; onclick: () => void };

const NAMES = ["document", "window", "localStorage", "SpeechSynthesisUtterance"] as const;
const page = globalThis as unknown as Record<string, unknown>;
const before = NAMES.map((name) => [name, page[name]] as const);

const voice = (lang: string, more: Partial<Voice> = {}): Voice => ({ name: lang, lang, localService: true, default: false, ...more });
const ONLINE = voice("pl-PL", { name: "Online", localService: false, default: true });

let spoken: (text: string) => string;
let languageOf: (text: string, fallback: string) => string;
let pickVoice: (voices: Voice[], code: string, tags?: string[]) => Voice | undefined;
let split: (text: string, code: string) => string[];
let readButton: (thread: string, index: number, text: string) => Button[];
let stopReading: (thread?: string, from?: number) => void;
let takeSound: () => void;

let voices: Voice[] = [];
let said: Words[] = [];
let buttons: Button[] = [];
let errors: string[] = [];
let left = 0;
let stops = 0;
const listeners: Record<string, (event: { key?: string; payload?: string }) => void> = {};
const stored: Record<string, string> = {};

beforeAll(async () => {
  installSmallDom();
  Object.assign(page.document as object, { querySelectorAll: () => buttons });
  page.localStorage = { getItem: () => null, setItem: (key: string, value: string) => { stored[key] = value; } };
  page.SpeechSynthesisUtterance = class {
    constructor(public text: string) {}
  };
  const listen = async (name: string, handler: (event: object) => void) => { listeners[name] = handler; };
  page.window = {
    __TAURI__: { core: { invoke: async () => {} }, event: { listen }, window: { getCurrentWindow: () => ({ label: "overlay" }) } },
    addEventListener: (name: string, handler: (event: object) => void) => { listeners[name] = handler; },
    speechSynthesis: { getVoices: () => voices, speak: (words: Words) => said.push(words), cancel: () => { stops++; } },
  };
  const ui = `${import.meta.dir}/../../desktop/ui`;
  ({ spoken, languageOf, pickVoice, split } = await import(`${ui}/spoken.js`));
  const reading = await import(`${ui}/reading.js`);
  ({ readButton, stopReading, takeSound } = reading);
  await reading.setupReading(() => { left++; }, (error: string) => errors.push(error));
});
afterAll(() => {
  for (const [name, value] of before) {
    if (value === undefined) delete page[name];
    else page[name] = value;
  }
});

const r = String.raw;

describe("the text of a reply for a voice", () => {
  test("has no signs of Markdown", () => {
    expect(spoken("## The *plan*\n\nUse **bold**, ~~old~~ and `npm install`.\n\n> A quote\n\n---\n\n- [x] One\n- Two:\n  1. a &amp; b\n  2. c\\*"))
      .toBe("The plan.\nUse bold, old and npm install.\nA quote.\nOne.\nTwo:\n1. a & b.\n2. c*.");
    expect(spoken("3. Three\n4. Four")).toBe("3. Three.\n4. Four.");
    expect(spoken("Water <b>is</b> wet.<br>Yes ✅ 👍🏽")).not.toMatch(/[<>✅👍]/u);
  });

  test("has no addresses", () => {
    expect(spoken("See [the guide](https://a.example/x?y=1) or ![a cat](https://a.example/cat.png).")).toBe("See the guide or a cat.");
    const bare = spoken("Open https://a.example/x_y(z)?q=1, <https://b.example>, `ftp://c.example/d` or www.d.example/e. Then wait.\n\n参见https://e.example/f。下一句。\n\n[1]: https://f.example");
    expect(bare).not.toMatch(/example|https|ftp|www/);
    expect(bare).toContain("Then wait.");
    expect(bare).toContain("下一句。");
  });

  test("leaves out blocks of code", () => {
    expect(spoken("Run this:\n\n```sh\nrm -rf /\n```\n\nThen:\n\n1. Do\n   ```\n   code\n   ```\n2. ```\n   only\n   ```")).toBe("Run this:\nThen:\n1. Do.");
    expect(spoken("```js\ncode()\n```")).toBe("");
    expect(spoken("---\n\n✅")).toBe("");
  });

  test("reads tables by rows", () => {
    expect(spoken("| Name | Price |\n|---|---|\n| **Tea** | 5 |\n| | 6 |")).toBe("Name, Price.\nTea, 5.\n6.");
  });

  test("reads short formulas and passes over long ones", () => {
    expect(spoken(r`So \(\frac{a}{b} \le x^2\) and $\alpha_1 \cdot 2$.`)).toBe("So a / b ≤ x² and alpha 1 · 2.");
    expect(spoken("Sum:\n\n$$\n\\sum_{i=1}^n i\n$$\n\nDone, from $5 to $10.")).toBe("Sum:\nDone, from $5 to $10.");
    const long = spoken(r`The matrix $\begin{pmatrix}1&2\end{pmatrix}$ and $a+b+c+d+e+f+g+h+i+j+k+l+m+n+o+p+q+r+s+t+u$ here.`);
    expect(long).toBe("The matrix … and … here.");
  });

  test("never has a private value", () => {
    const secret = "[[secret:github-token-a1b2c3]]";
    const everywhere = [
      `Set ${secret} here.`, `\`TOKEN=${secret}\``, `**${secret}**`, `- ${secret}`, `# ${secret}`, `[${secret}](https://a.example/${secret})`,
      `| a |\n|---|\n| ${secret} |`, `$x = ${secret}$`, `> ${secret}`, `<b title="${secret}">${secret}</b>`, "```\n" + secret + "\n```",
      `![${secret}](x)`, secret.toUpperCase(), "Cut off [[secret:github-token-a1b", "Cut off [[secret:github-token-a1b2c3]",
    ].map(spoken).join("\n");
    expect(everywhere).not.toMatch(/secret|github|token-|a1b/i);
    expect(everywhere).toContain("Set … here.");
  });
});

describe("the voice", () => {
  test("knows the language of a reply", () => {
    for (const [code, text] of Object.entries({
      en: "This is the answer to your question.",
      pl: "To jest odpowiedź na twoje pytanie i nie ma w niej nic więcej.",
      de: "Das ist die Antwort auf deine Frage.",
      es: "Esta es la respuesta a la pregunta de los usuarios.",
      fr: "Voici la réponse à votre question pour les utilisateurs.",
      ja: "これは質問への回答です。React を使います。",
      zh: "这是您问题的答案，请使用 React。",
      ko: "이것은 질문에 대한 답변입니다.",
      ru: "Это ответ на ваш вопрос.",
      uk: "Це відповідь на ваше запитання, її надіслано.",
    })) expect([code, languageOf(text, "en")]).toEqual([code, code]);
    expect(languageOf("Zrobione: npm install react", "pl")).toBe("pl");
    expect(languageOf("42", "de")).toBe("de");
  });

  test("fits the language, or is the default one", () => {
    const all = [voice("en-GB"), voice("en-US", { default: true }), voice("pl-PL")];
    expect(pickVoice(all, "pl")?.lang).toBe("pl-PL");
    expect(pickVoice(all, "en", ["en-GB"])?.lang).toBe("en-US");
    expect(pickVoice(all, "fr")?.lang).toBe("en-US");
    // The region of the system, and then the most usual one.
    expect(pickVoice([voice("zh_HK"), voice("zh_CN")], "zh", ["pl-PL"])?.lang).toBe("zh_CN");
    expect(pickVoice([voice("en-US"), voice("en-GB")], "en", ["en-GB"])?.lang).toBe("en-GB");
    expect(pickVoice([], "pl")).toBeUndefined();
  });

  test("is never an online one", () => {
    expect(pickVoice([ONLINE], "pl", ["pl-PL"])).toBeUndefined();
    expect(pickVoice([ONLINE, voice("en-US")], "pl", ["pl-PL"])?.lang).toBe("en-US");
    expect(pickVoice([{ ...ONLINE, localService: undefined } as unknown as Voice], "pl")).toBeUndefined();
  });

  test("gets short pieces of whole sentences", () => {
    const text = "One sentence is here. ".repeat(30);
    const parts = split(text, "en");
    expect(parts.every((part) => part.length <= 160 && part.endsWith("."))).toBe(true);
    expect(parts.join(" ")).toBe(text.trim());
    const long = `${"word ".repeat(100)}end`;
    expect(split(long, "en").join(" ")).toBe(long);
    expect(Math.max(...split(long, "en").map(({ length }) => length))).toBeLessThanOrEqual(160);
    expect(split("字".repeat(400), "zh").join("")).toBe("字".repeat(400));
    expect(split("😀".repeat(200), "en").join("")).toBe("😀".repeat(200));
    expect(split("", "en")).toEqual([]);
  });
});

describe("reading a reply aloud", () => {
  const POLISH = "To jest odpowiedź na pytanie. ".repeat(10);
  beforeEach(() => {
    stopReading();
    voices = [ONLINE, voice("en-US", { default: true }), voice("pl-PL")];
    [said, buttons, errors, left, stops] = [[], [], [], 0, 0];
  });
  const button = (thread: string, index: number, text: string) => {
    const [made] = readButton(thread, index, text);
    buttons.push(made);
    return made;
  };

  test("goes on piece by piece with a local voice, until its end", () => {
    const read = button("a", 1, POLISH);
    expect(read.title).toBe("Read aloud");
    read.onclick();
    expect(read.title).toBe("Stop reading");
    expect(left).toBe(1);
    expect(said.length).toBe(1);
    for (let index = 0; index < said.length; index++) said[index].onend();
    expect(said.length).toBe(split(spoken(POLISH), "pl").length);
    expect(said.every(({ voice, lang }) => voice?.localService === true && lang === "pl-PL")).toBe(true);
    expect(read.title).toBe("Read aloud");
    expect(errors).toEqual([]);
  });

  test("has no button without a local voice or without text", () => {
    expect(readButton("a", 1, "```\ncode\n```")).toEqual([]);
    voices = [ONLINE];
    const read = button("a", 1, POLISH);
    expect(read.hidden).toBe(true);
    read.onclick();
    expect(said).toEqual([]);
    voices = [voice("pl-PL")];
    (page.window as { speechSynthesis: { onvoiceschanged: () => void } }).speechSynthesis.onvoiceschanged();
    expect(read.hidden).toBe(false);
  });

  test("leaves the choice to WebKit, where every voice is local and a default", () => {
    voices = [voice("en-US", { name: "Bells", default: true }), voice("pl-PL", { default: true })];
    button("a", 1, "This is the answer.").onclick();
    expect(said[0]).toMatchObject({ lang: "en-US" });
    expect(said[0].voice).toBeUndefined();
  });

  test("another reply stops the first", async () => {
    const [one, two] = [button("a", 1, POLISH), button("a", 3, POLISH)];
    one.onclick();
    two.onclick();
    expect([one.title, two.title, stops]).toEqual(["Read aloud", "Stop reading", 1]);
    // The end of the stopped text arrives late.
    said[0].onerror();
    said[0].onend();
    expect(said.length).toBe(1);
    await Bun.sleep(200);
    expect(said.length).toBe(2);
    expect(errors).toEqual([]);
    two.onclick();
    expect([two.title, stops]).toEqual(["Read aloud", 2]);
  });

  test("stops for a deleted thread, a closed card, another window and the microphone", () => {
    const read = button("a", 1, POLISH);
    const reads = () => read.title === "Stop reading";
    read.onclick();
    stopReading("b");
    listeners["asc:hidden"]({ payload: "overlay-2" });
    listeners.storage({ key: "theme" });
    expect(reads()).toBe(true);
    for (const stop of [
      () => stopReading("a"),
      () => listeners["asc:hidden"]({ payload: "overlay" }),
      () => listeners.storage({ key: "sound" }),
      () => listeners.pagehide({}),
      takeSound,
    ]) {
      if (!reads()) read.onclick();
      expect(reads()).toBe(true);
      stop();
      expect(reads()).toBe(false);
    }
    expect(stored.sound).toBeString();
  });

  test("stops for an edited question only when the reply goes away", () => {
    const read = button("a", 3, POLISH);
    read.onclick();
    stopReading("a", 4);
    expect(read.title).toBe("Stop reading");
    stopReading("a", 2);
    expect(read.title).toBe("Read aloud");
  });

  test("tells about a voice that fails", () => {
    const read = button("a", 1, POLISH);
    read.onclick();
    said[0].onerror();
    expect(errors).toEqual(["The system voice could not read this reply."]);
    expect(read.title).toBe("Read aloud");
  });
});
