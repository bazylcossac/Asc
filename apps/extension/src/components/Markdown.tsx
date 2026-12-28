import { useEffect, useRef } from "react";
import "@/lib/desktop-ui";
import { growingMarkdown } from "@desktop/markdown.js";
import mathFonts from "@desktop/vendor/katex-fonts.css?raw";
import { addMathFonts } from "@/lib/math-fonts";

let hasMathFonts = false;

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
    // A page gets the fonts only with the first formula, and Chrome loads only those in use.
    if (!hasMathFonts && target.current.querySelector(".math")) {
      hasMathFonts = true;
      addMathFonts(mathFonts);
    }
  }, [text]);
  return <div ref={target} className="message-text markdown" />;
}
