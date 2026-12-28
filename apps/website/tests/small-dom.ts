/** The few parts of a page that markdown.js uses. Bun has none of its own. */
export class SmallNode {
  parentNode: SmallNode | null = null;
  childNodes: SmallNode[] = [];
  attributes: Record<string, string> = {};
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  constructor(
    public nodeName: string,
    public data = "",
  ) {}
  get className() {
    return this.attributes.class ?? "";
  }
  set className(value: string) {
    this.attributes.class = value;
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get lastChild() {
    return this.childNodes.at(-1) ?? null;
  }
  get nextSibling(): SmallNode | null {
    const all = this.parentNode?.childNodes ?? [];
    return all[all.indexOf(this) + 1] ?? null;
  }
  get textContent(): string {
    return this.data + this.childNodes.map((child) => child.textContent).join("");
  }
  set textContent(value: string) {
    this.childNodes = [];
    this.append(value);
  }
  setAttribute(name: string, value: string) {
    this.attributes[name] = String(value);
  }
  appendChild(child: SmallNode) {
    this.append(child);
    return child;
  }
  append(...children: (SmallNode | string)[]) {
    for (const child of children) {
      const node = typeof child === "string" ? new SmallNode("#text", child) : child;
      if (node.nodeName === "#fragment") {
        this.append(...node.childNodes.slice());
        continue;
      }
      node.remove();
      node.parentNode = this;
      this.childNodes.push(node);
    }
  }
  remove() {
    const all = this.parentNode?.childNodes;
    all?.splice(all.indexOf(this), 1);
    this.parentNode = null;
  }
  cloneNode(deep: boolean): SmallNode {
    const copy = new SmallNode(this.nodeName, this.data);
    Object.assign(copy.attributes, this.attributes);
    Object.assign(copy.style, this.style);
    Object.assign(copy.dataset, this.dataset);
    if (deep) copy.append(...this.childNodes.map((child) => child.cloneNode(true)));
    return copy;
  }
  isEqualNode(other: SmallNode) {
    return outline(this, true) === outline(other, true);
  }
  querySelectorAll(name: string): SmallNode[] {
    return this.childNodes.flatMap((child) => [
      ...(child.className.split(" ").includes(name.slice(1)) ? [child] : []),
      ...child.querySelectorAll(name),
    ]);
  }
}

/** The nodes as a short text: a formula is its source in <m>, or in <M> if it has its own line. */
export function outline(node: SmallNode, whole = false): string {
  if (node.nodeName === "#text") return node.data;
  const { source } = node.dataset;
  if (source && !whole) return node.className.includes("math-block") ? `<M>${source}</M>` : `<m>${source}</m>`;
  const inside = node.childNodes.map((child) => outline(child, whole)).join("");
  if (whole) return `<${node.nodeName} ${JSON.stringify([node.attributes, node.style, node.dataset])}>${inside}</>`;
  if (node.className === "math-open") return `<open>${inside}</open>`;
  return `<${node.nodeName}>${inside}</${node.nodeName}>`;
}

export function installSmallDom() {
  const entities: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
  const document = {
    documentElement: { lang: "en" },
    // An old page without a doctype. KaTeX itself refuses to draw there.
    compatMode: "BackCompat",
    createDocumentFragment: () => new SmallNode("#fragment"),
    createTextNode: (text: string) => new SmallNode("#text", text),
    createElementNS: (_: string, name: string) => new SmallNode(name),
    createElement(name: string) {
      const node = new SmallNode(name);
      if (name === "textarea")
        Object.defineProperty(node, "innerHTML", {
          set: (text: string) => Object.assign(node, { value: entities[text] ?? text }),
        });
      return node;
    },
  };
  Object.assign(globalThis, {
    document,
    window: Object.assign(globalThis.window ?? {}, { __TAURI__: { core: { invoke: async () => {} } } }),
  });
}
