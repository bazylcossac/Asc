import { useEffect, useRef, useState } from "react";
import type { Message } from "@/lib/types";
import { IconButton } from "./Icon";
import Markdown from "./Markdown";
import { useChat } from "./Providers/ChatProvider";

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <IconButton
      icon={copied ? "check" : "copy"}
      label="Copy reply"
      className="icon-button copy"
      onClick={() =>
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1400);
        })
      }
    />
  );
}

function Bubble({ message }: { message: Message }) {
  const { role, text, images, link, name, live, error } = message;
  if (role === "user")
    return (
      <article className="message user enter" aria-label="You">
        {!!images?.length && (
          <div className="message-images">
            {images.map((image) => (
              <img key={image.id} src={image.dataUrl} alt={image.name} />
            ))}
          </div>
        )}
        <div className="message-text">{text}</div>
        {link && <p className="small muted">With the address of this page</p>}
      </article>
    );
  return (
    <article className="message assistant" aria-label={name}>
      {text ? (
        <Markdown text={text} />
      ) : (
        live && (
          <div className="waiting" aria-label={`Waiting for ${name}`}>
            <i />
            <i />
            <i />
          </div>
        )
      )}
      {error && <p className="failed small">{error}</p>}
      {!live && text && (
        <footer className="message-details enter">
          <CopyButton text={text} />
          <span>{name}</span>
        </footer>
      )}
    </article>
  );
}

const Messages = () => {
  const { messages } = useChat();
  const view = useRef<HTMLElement>(null);
  const atEnd = useRef(true);
  const last = messages.at(-1);

  // The view follows a reply until the user scrolls up.
  useEffect(() => {
    const box = view.current;
    if (!box) return;
    if (last?.live && !last.text) atEnd.current = true;
    if (atEnd.current) box.scrollTop = box.scrollHeight;
  }, [last]);

  if (!messages.length) return null;
  return (
    <section
      ref={view}
      className="messages"
      aria-label="Messages"
      onScroll={({ currentTarget: box }) => {
        atEnd.current = box.scrollHeight - box.scrollTop - box.clientHeight < 70;
      }}
    >
      <div className="transcript" aria-live="polite">
        {messages.map((message) => (
          <Bubble key={message.id} message={message} />
        ))}
      </div>
    </section>
  );
};

export default Messages;
