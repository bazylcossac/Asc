import { useEffect, useRef } from "react";
import "@/lib/desktop-ui";
import { growingMarkdown } from "@desktop/markdown.js";

export default function Markdown({ text }: { text: string }) {
  const target = useRef<HTMLDivElement>(null);
  const drawn = useRef<{ text: string; draw: (text: string) => void }>(null);
  useEffect(() => {
    if (!target.current) return;
    if (!drawn.current || !text.startsWith(drawn.current.text)) {
      target.current.replaceChildren();
      drawn.current = { text, draw: growingMarkdown(target.current) };
    }
    drawn.current.text = text;
    drawn.current.draw(text);
  }, [text]);
  return <div ref={target} className="message-text markdown" />;
}
