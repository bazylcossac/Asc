export function node<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const item = document.createElement(tag);
  if (className) item.className = className;
  item.append(...children);
  return item;
}

export function button(
  label: string,
  style: "primary" | "secondary" | "danger",
  run: () => unknown,
): HTMLButtonElement {
  const item = node("button", `button ${style}`, label);
  item.type = "button";
  item.onclick = () => void run();
  return item;
}

export const openPage = (url: string) =>
  void window.open(url, "_blank", "noopener,noreferrer");
