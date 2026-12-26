import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { FILE_TYPES, readFile } from "@/lib/image";
import { Icon, IconButton } from "./Icon";
import ProviderPicker from "./ProviderPicker";
import { useAccount } from "./Providers/AccountProvider";
import { MAX_IMAGES } from "./Providers/AppProvider";
import { MAX_QUESTION, useChat } from "./Providers/ChatProvider";

/** The same as in Asc Desktop. One with a space at the end waits for the rest. */
const SUGGESTIONS = [
  ["Explain", "Explain what’s on this screen."],
  ["Extract text", "Extract the text from this screenshot."],
  ["Translate", "Translate the text in this screenshot into "],
];

const SIGN_IN = {
  checking: "Checking your sign-in…",
  signed_out: "Sign in to Asc to ask a question.",
  unavailable: "Could not check your sign-in.",
};

// A page can click in here from its own scripts, so only real events may ask or send.
const Composer = ({
  inputRef,
}: {
  inputRef: RefObject<HTMLTextAreaElement | null>;
}) => {
  const { preferences, connectionState, openAccount, accountNotice } =
    useAccount();
  const {
    images,
    setImages,
    notice: chatNotice,
    setNotice,
    quote,
    setQuote,
    addRegion,
    messages,
    ask,
    canAsk,
    isPending,
    stop,
    hasLink,
    toggleLink,
  } = useChat();
  const notice = chatNotice || accountNotice;
  const [text, setText] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const suggesting = !messages.length && !!images.length && !text;

  useLayoutEffect(() => {
    const field = inputRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${Math.min(120, field.scrollHeight)}px`;
  }, [text, inputRef]);

  const send = (question: string) => {
    setText(ask(question) ? "" : question);
    // The button that sent it is about to go away.
    inputRef.current?.focus();
  };

  const attach = async (chosen: File) => {
    setNotice("");
    try {
      const dataUrl = await readFile(chosen);
      if (images.length >= MAX_IMAGES)
        throw new Error(`One message can have up to ${MAX_IMAGES} images.`);
      setImages((all) => [
        ...all,
        { id: crypto.randomUUID(), name: chosen.name, dataUrl },
      ]);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
    inputRef.current?.focus();
  };

  return (
    <>
      <div id="preview" hidden={!!messages.length || !images.length}>
        <div
          id="suggestions"
          className={suggesting ? "" : "closed"}
          inert={!suggesting}
        >
          <div className="suggestions" role="group" aria-label="Suggested questions">
            {SUGGESTIONS.map(([label, question]) => (
              <button
                key={label}
                className="button secondary"
                type="button"
                title={question}
                onClick={(event) => {
                  if (!event.nativeEvent.isTrusted) return;
                  if (canAsk && !question.endsWith(" ")) return send(question);
                  setText(question);
                  inputRef.current?.focus();
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="compose-area">
        {notice && (
          <p className="notice error" role="alert">
            {notice}
          </p>
        )}
        {preferences.provider === "asc" && connectionState !== "signed_in" && (
          <div id="connection" className="notice" role="status">
            <span>{SIGN_IN[connectionState]}</span>
            {connectionState !== "checking" && (
              <button
                className="button"
                type="button"
                onClick={(event) => {
                  if (event.nativeEvent.isTrusted) openAccount();
                }}
              >
                {connectionState === "signed_out" ? "Sign in" : "Open account"}
              </button>
            )}
          </div>
        )}
        <div className="composer">
          {(!!images.length || hasLink) && (
            <div className="attachment">
              <div id="attachment-images">
                {images.map((image) => (
                  <div key={image.id} className="attached">
                    <img src={image.dataUrl} alt={image.name} title={image.name} />
                    <IconButton
                      icon="close"
                      label="Remove image"
                      onClick={() => {
                        setImages((all) =>
                          all.filter(({ id }) => id !== image.id),
                        );
                        inputRef.current?.focus();
                      }}
                    />
                  </div>
                ))}
                {hasLink && (
                  <div className="attached small" title={window.location.href}>
                    <Icon name="link" />
                    <span className="page-address">{window.location.host}</span>
                    <IconButton
                      icon="close"
                      label="Remove the page address"
                      onClick={toggleLink}
                    />
                  </div>
                )}
              </div>
            </div>
          )}
          {quote && (
            <div className="reply-to">
              <blockquote className="quoted">{quote}</blockquote>
              <IconButton
                icon="close"
                label="Remove quote"
                onClick={() => {
                  setQuote("");
                  inputRef.current?.focus();
                }}
              />
            </div>
          )}
          <textarea
            ref={inputRef}
            rows={1}
            maxLength={MAX_QUESTION}
            aria-label="Message"
            placeholder={
              images.length > 1
                ? "Ask about these regions"
                : images.length
                  ? "Ask about this region"
                  : "Ask anything"
            }
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key !== "Enter" ||
                event.shiftKey ||
                event.nativeEvent.isComposing
              )
                return;
              event.preventDefault();
              if (event.nativeEvent.isTrusted) send(text);
            }}
            onPaste={(event) => {
              const image = [...event.clipboardData.files].find(({ type }) =>
                type.startsWith("image/"),
              );
              if (!image) return;
              event.preventDefault();
              void attach(image);
            }}
          />
          <div className="composer-controls">
            <ProviderPicker />
            <span className="divider" />
            <IconButton
              icon="attach"
              label="Attach image"
              onClick={() => file.current?.click()}
            />
            <IconButton
              icon="capture"
              label="Add another region to this thread"
              disabled={isPending}
              onClick={(event) => {
                if (event.nativeEvent.isTrusted) addRegion();
              }}
            />
            <IconButton
              icon="link"
              label="Attach the address of this page"
              aria-pressed={hasLink}
              onClick={toggleLink}
            />
            <input
              ref={file}
              type="file"
              accept={FILE_TYPES.join(",")}
              hidden
              onChange={(event) => {
                const chosen = event.target.files?.[0];
                if (chosen) void attach(chosen);
                event.target.value = "";
              }}
            />
            <span className="spacer" />
            {stop ? (
              <button
                id="cancel"
                className="button secondary"
                type="button"
                onClick={(event) => {
                  if (event.nativeEvent.isTrusted) stop();
                }}
              >
                Stop
              </button>
            ) : (
              <IconButton
                id="send"
                icon="up"
                label="Send"
                title="Send (Enter)"
                className="icon-button primary"
                disabled={!canAsk || !text.trim()}
                onClick={(event) => {
                  if (event.nativeEvent.isTrusted) send(text);
                }}
              />
            )}
          </div>
        </div>
      </div>
    </>
  );
};

export default Composer;
