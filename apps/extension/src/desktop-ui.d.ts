declare module "@desktop/markdown.js" {
  /** Draws a reply that grows. Each call gets the whole text. */
  export function growingMarkdown(target: HTMLElement): (text: string) => void;
}
declare module "virtual:asc-icons" {
  const symbols: string;
  export default symbols;
}
