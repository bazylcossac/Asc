import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { installSmallDom, outline, SmallNode } from "./small-dom";

const page = globalThis as { document?: unknown; window?: unknown };
const before = { document: page.document, window: page.window };
let markdown: (text: string) => SmallNode[];
let growingMarkdown: (target: SmallNode) => (text: string) => void;

beforeAll(async () => {
  installSmallDom();
  ({ markdown, growingMarkdown } = (await import(`${import.meta.dir}/../../desktop/ui/markdown.js`)));
});
afterAll(() => {
  for (const name of ["document", "window"] as const) {
    if (before[name] === undefined) delete page[name];
    else page[name] = before[name];
  }
});

const show = (text: string) => markdown(text).map((node) => outline(node)).join("");
function grow(text: string, step = 1) {
  const target = new SmallNode("div");
  const draw = growingMarkdown(target);
  const seen: string[] = [];
  for (let end = step; end < text.length + step; end += step) {
    draw(text.slice(0, end));
    seen.push(target.childNodes.map((node) => outline(node)).join(""));
  }
  return { target, seen };
}
const r = String.raw;

describe("formulas in a reply", () => {
  test("each kind of delimiter", () => {
    expect(show(r`So $x_1 * y_1 * z$ and \(f'(x) = \frac{a}{h}\).`)).toBe(r`<p>So <m>$x_1 * y_1 * z$</m> and <m>\(f'(x) = \frac{a}{h}\)</m>.</p>`);
    expect(show(r`A $$x^2$$ and \[y\] here`)).toBe(r`<p>A <M>$$x^2$$</M> and <M>\[y\]</M> here</p>`);
    expect(show("$a +\nb$")).toBe("<p><m>$a +\nb$</m></p>");
    expect(show("```math\n\\frac{1}{2}\n```")).toBe("<M>```math\n\\frac{1}{2}\n```</M>");
  });

  test("a matrix keeps its rows", () => {
    const text = r`\[\begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix}\]`;
    expect(show(text)).toBe(`<M>${text}</M>`);
    expect(markdown(text)[0].querySelectorAll(".col-align-c").length).toBe(2);
  });

  test("lines of a formula are no heading, list or quote", () => {
    const formula = "$$\nx\n=\ny\n- b\n+ c\n> d\n# e\n$$".replace("# e", "z");
    expect(show(formula)).toBe(`<M>${formula}</M>`);
    expect(show(`The sum:\n${formula}\nis here.`)).toBe(`<p>The sum:</p><M>${formula}</M><p>is here.</p>`);
    expect(show(`- The sum:\n  ${formula.replaceAll("\n", "\n  ")}\n- Next`)).toBe(`<ul><li>The sum:<M>${formula}</M></li><li>Next</li></ul>`);
    expect(show(`${formula}, where $x$ is one`)).toBe(`<p><M>${formula}</M>, where <m>$x$</m> is one</p>`);
  });

  test("in lists, tables, quotes, headings and bold text", () => {
    expect(show(r`## The $n$th \(x\)`)).toBe(r`<h4>The <m>$n$</m>th <m>\(x\)</m></h4>`);
    expect(show("1. $x$\n2. **so $a*b*c$ too**")).toBe("<ol><li><m>$x$</m></li><li><strong>so <m>$a*b*c$</m> too</strong></li></ol>");
    expect(show("> $$\n> x\n> $$")).toBe("<blockquote><M>$$\nx\n$$</M></blockquote>");
    expect(show("| a | b |\n|---|---|\n| $x$ | $|y| + 1$ |\n| $5 | $6 |"))
      .toBe("<div><table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td><m>$x$</m></td><td><m>$|y| + 1$</m></td></tr><tr><td>$5</td><td>$6</td></tr></tbody></table></div>");
  });

  test("code keeps its dollars", () => {
    expect(show("`$x$` and `` \\(y\\) ``")).toBe("<p><code>$x$</code> and <code>\\(y\\)</code></p>");
    expect(show("```sh\necho $a$\n$$\nx\n$$\n```")).not.toContain("<m>");
    expect(show("```sh\necho $a$\n$$\nx\n$$\n```")).not.toContain("<M>");
    expect(show("Set $x to `y$`")).toBe("<p>Set $x to <code>y$</code></p>");
  });

  test("prices, names and escaped characters are text", () => {
    for (const text of [
      "It costs $5 and $10.", "$5-$10 or $1,000/$2,000", "US$5 and A$6", "10$ or 20$", "$5 for 3$", "$HOME/bin:$PATH",
      "$AAPL,$TSLA", "One $ and $ two", "$ x $", "Only $x", "$$", "$$ $$",
    ]) expect(show(text)).toBe(`<p>${text}</p>`);
    expect(show(r`\$x\$ and \\(y\\)`)).toBe(r`<p>$x$ and \(y\)</p>`);
    expect(show(r`\$$x$`)).toBe("<p>$<m>$x$</m></p>");
    expect(show(r`See \[1\]`)).toBe("<p>See [1]</p>");
    expect(show(r`\[text\](https://asc.com) and [link](https://asc.com)`)).toContain("[text](");
  });

  test("an unclosed formula ends with its paragraph", () => {
    expect(show("Let $x be **bold**\n\nand $y$")).toBe("<p>Let $x be <strong>bold</strong></p><p>and <m>$y$</m></p>");
    expect(show("$$\nx\n\n**bold** $$")).toBe("<p>$$<br></br>x</p><p><strong>bold</strong> $$</p>");
    expect(show("$" + "x".repeat(6000) + "$")).not.toContain("<m>");
  });

  test("a percent sign does not hide the rest", () => {
    expect(markdown("$p = 50%$")[0].textContent).toContain("%");
  });
});

describe("a formula that cannot be shown", () => {
  for (const [name, tex] of [
    ["is not valid", r`\frac{a`],
    ["has a link", r`\href{https://asc.com}{x}`],
    ["has an image", r`\includegraphics{https://asc.com/x.png}`],
    ["has HTML", r`\htmlStyle{color:red}{x}`],
    ["never ends", r`\def\a{\a\a}\a`],
    ["grows from a definition", r`\def\a{${"x".repeat(2000)}}${r`\a`.repeat(900)}`],
    ["is very deep", r`\sqrt{`.repeat(300) + "x" + "}".repeat(300)],
  ]) test(`${name} keeps its source`, () => {
    const started = performance.now();
    expect(show(`\\(${tex}\\)`)).toBe(`<p>\\(${tex}\\)</p>`);
    expect(show(`$$${tex}$$`)).toBe(`<p>$$${tex}$$</p>`);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  test("a private value stays a button", () => {
    const secret = "[[secret:token-0a1b2c]]";
    const [paragraph] = markdown(`$x = ${secret}$`);
    expect(paragraph.querySelectorAll(".secret-value").map((chip) => chip.textContent)).toEqual(["token"]);
  });
});

const REPLY = [
  r`# The $n$th sum`, r`Price: $5 and $10, **but** \(a_1 * b_1\) is *math* and $x_1$.`,
  "Then:\n$$\nx\n=\ny\n- b\n\\\\\n+ c\n$$\nand more", "- one $x$\n- two\n  \\[\n  \\frac{a}{b}\n  - c\n  \\]\n- three",
  "| a | b |\n|---|---|\n| $x$ | $|y|$ |\n| 1 | $5 |", "```math\nx\n\n- y\n```", "```js\nconst a = `$x$`;\n```",
  "> \\[\n> a\n> = b\n> \\]", "Broken $\\frac{a$ and $$open\n- list $", "$$\nnever closed\n- a\n\n- b", r`End \[ z \]`,
].join("\n\n");

describe("a reply that grows", () => {
  test("ends like the finished one, whatever the pieces are", () => {
    for (const step of [1, 2, 3, 7, 40, 10_000])
      expect(grow(REPLY, step).seen.at(-1)).toBe(show(REPLY));
  });

  test("shows a formula as its source until it ends", () => {
    const { seen } = grow(r`So \(a_1 * b_1 * c\) is *it*`);
    const shown = [...new Set(seen.map((text) => text.replace(/<open>.+<\/open>/, "…")))];
    expect(shown.slice(0, 6)).toEqual(["<p>S</p>", "<p>So</p>", "<p>So </p>", r`<p>So \</p>`, "<p>So …</p>", r`<p>So <m>\(a_1 * b_1 * c\)</m></p>`]);
    const block = grow("Text\n\n$$\nx\n=\ny\n- b\n$$").seen.filter((text) => text.includes("$$"));
    expect(block.every((text) => /^<p>Text<\/p>(<p><open>[^<]+<\/open><\/p>|<M>[^<]+<\/M>)$/.test(text))).toBe(true);
  });

  test("keeps the Markdown after a price", () => {
    expect(grow("It is $5 and **bold** text").seen).toContain("<p>It is $5 and <strong>bold</strong> t</p>");
  });

  test("keeps a finished formula in the page", () => {
    const target = new SmallNode("div");
    const draw = growingMarkdown(target);
    const text = "First $x$\n\n$$y$$\n\nThird";
    draw(text);
    const [first, second] = target.childNodes;
    for (let end = 0; end < 20; end++) draw(text + " more $z$ words".slice(0, end));
    draw(text + "\n\nFourth $a$\n\nFifth");
    expect(target.childNodes[0]).toBe(first);
    expect(target.childNodes[1]).toBe(second);
  });

  test("stays fast with many formulas and dollars", () => {
    const started = performance.now();
    markdown("$x_1$ ".repeat(1000));
    markdown("$a ".repeat(5000));
    markdown("\\(a ".repeat(2000));
    markdown("$$\n".repeat(1500));
    markdown("a\n$$b\n".repeat(500));
    expect(performance.now() - started).toBeLessThan(5000);
  });
});
