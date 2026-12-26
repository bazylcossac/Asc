declare module "@desktop/markdown.js" {
  /** Draws a reply that grows. Each call gets the whole text. */
  export function growingMarkdown(target: HTMLElement): (text: string) => void;
}
declare module "*/quote.js" {
  export function withQuote(quote: string, text: string): string;
  export function splitQuote(message: string): { quote: string; text: string };
  /** Shows a button at the text selected in an answer. Returns its cleanup. */
  export function setupReply(
    messages: HTMLElement,
    reply: (quote: string) => void,
  ): () => void;
}
declare module "virtual:asc-icons" {
  const symbols: string;
  export default symbols;
}
