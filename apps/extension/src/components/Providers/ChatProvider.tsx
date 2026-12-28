import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";
import { RpcClientError, type DesktopProvider } from "@asc/contracts";
import { withQuote } from "@desktop/quote.js";
import { askDesktop } from "@/lib/desktop-client";
import { api } from "@/lib/messaging";
import { page } from "@/lib/page";
import { PROVIDER_NAMES } from "@/lib/providers";
import type { Chat, Message, Picture } from "@/lib/types";
import { useAccount } from "./AccountProvider";
import { MAX_IMAGES, useAppContext } from "./AppProvider";

/** The server refuses a longer one. */
export const MAX_QUESTION = 8000;

type ChatContextType = {
  images: Picture[];
  setImages: (change: (images: Picture[]) => Picture[]) => void;
  notice: string;
  setNotice: (notice: string) => void;
  /** The part of an answer that the next question is about. */
  quote: string;
  setQuote: (quote: string) => void;
  /** Selects another region for this chat. */
  addRegion: () => void;
  messages: Message[];
  /** False when the question cannot go out and should stay in the field. */
  ask: (text: string) => boolean;
  isPending: boolean;
  /** Set while the answer comes from this computer and can be stopped. */
  stop?: () => void;
  canAsk: boolean;
  /** The address of the page, once the user attached it. */
  link: string;
  toggleLink: () => void;
  /** Changes with each new thread. */
  threadKey: number;
  newThread: () => void;
};

const ChatContext = createContext<ChatContextType | null>(null);

/** The conversation of one card. */
export const ChatProvider = ({
  chat,
  children,
}: PropsWithChildren<{ chat: Chat }>) => {
  const { changeChat, startSelection } = useAppContext();
  const { preferences, connectionState, signedOut } = useAccount();
  const { id: chatId, images, notice } = chat;
  const setImages = (change: (images: Picture[]) => Picture[]) =>
    changeChat(chatId, (chat) => ({ images: change(chat.images) }));
  const setNotice = (notice: string) => changeChat(chatId, () => ({ notice }));
  const [messages, setMessages] = useState<Message[]>([]);
  const [isPending, setIsPending] = useState(false);
  const [link, setLink] = useState("");
  const [quote, setQuote] = useState("");
  const [threadKey, setThreadKey] = useState(0);
  const running = useRef<AbortController>(null);
  /** Asc Desktop keeps the context, so follow-ups send only what is new. */
  const desktopThread = useRef<{
    id: string;
    provider: DesktopProvider;
    sent: Set<string>;
  }>(null);

  useEffect(() => () => running.current?.abort(), []);
  const newThread = () => {
    running.current?.abort();
    running.current = null;
    desktopThread.current = null;
    setMessages([]);
    setImages(() => []);
    setNotice("");
    setLink("");
    setQuote("");
    setIsPending(false);
    setThreadKey((key) => key + 1);
  };

  const askOnThisComputer = async (
    provider: DesktopProvider,
    text: string,
    pictures: Picture[],
    onText: (text: string) => void,
    signal: AbortSignal,
  ) => {
    if (desktopThread.current?.provider !== provider)
      desktopThread.current = {
        id: crypto.randomUUID(),
        provider,
        sent: new Set(),
      };
    const thread = desktopThread.current;
    // After a change of provider, the last picture gives the most context.
    const image = pictures.filter(({ id }) => !thread.sent.has(id)).at(-1);
    const answer = await askDesktop(
      { conversationId: thread.id, provider, text, image: image?.dataUrl },
      onText,
      signal,
    );
    for (const { id } of pictures) thread.sent.add(id);
    return answer;
  };

  const { provider } = preferences;
  const canAsk =
    !isPending && (provider !== "asc" || connectionState === "signed_in");

  const refusal = (text: string) => {
    if (text.length > MAX_QUESTION)
      return "The quote and the question are too long together. Select a shorter part of the answer.";
    if (provider === "asc") return "";
    if (images.length > 1)
      return "Asc Desktop accepts one image per question. Remove the extra one and send it with your next question.";
    return images.every(({ dataUrl }) => /^data:image\/(png|jpeg);/.test(dataUrl))
      ? ""
      : "Asc Desktop accepts PNG and JPEG images.";
  };

  const ask = (question: string) => {
    if (!question.trim() || !canAsk) return false;
    const text = withQuote(quote, question.trim());
    const reason = refusal(text);
    setNotice(reason);
    if (!reason) void send(text);
    return !reason;
  };

  const send = async (text: string) => {
    const id = crypto.randomUUID();
    const earlier = messages.flatMap((message) => message.images ?? []);
    const pictures = [...earlier, ...images];
    setMessages((all) => [
      ...all,
      { id: `user-${id}`, role: "user", text, images, link: link || undefined },
      { id, role: "assistant", text: "", name: PROVIDER_NAMES[provider], live: true },
    ]);
    setImages(() => []);
    setLink("");
    setQuote("");
    setIsPending(true);
    const change = (part: Partial<Message>) =>
      setMessages((all) =>
        all.map((message) =>
          message.id === id ? { ...message, ...part } : message,
        ),
      );
    const controller = new AbortController();
    running.current = controller;
    try {
      if (provider === "asc") {
        // The server keeps nothing, so each question brings the pictures of the thread.
        const { message } = await api.describe({
          query: text,
          imageUrls: pictures.slice(-MAX_IMAGES).map(({ dataUrl }) => dataUrl),
          websiteUrl: link || undefined,
        });
        change({ text: message.content, live: false });
      } else {
        const answer = await askOnThisComputer(
          provider,
          link ? `${text}\n\nWebsite reference: ${link}` : text,
          pictures,
          (part) => change({ text: part }),
          controller.signal,
        );
        change({ text: answer, live: false });
      }
    } catch (error) {
      if (error instanceof RpcClientError && error.code === "NOT_CONNECTED")
        signedOut();
      change({
        live: false,
        error: controller.signal.aborted
          ? "Stopped."
          : error instanceof Error
            ? error.message
            : "No reply. Send the question again to retry.",
      });
    } finally {
      // A new thread may already wait for its own reply.
      if (running.current === controller) setIsPending(false);
    }
  };

  return (
    <ChatContext.Provider
      value={{
        images,
        setImages,
        notice,
        setNotice,
        quote,
        setQuote,
        addRegion: () => startSelection(chatId),
        messages,
        ask,
        isPending,
        stop:
          isPending && provider !== "asc"
            ? () => running.current?.abort()
            : undefined,
        canAsk,
        link,
        toggleLink: () => {
          if (link) setLink("");
          else void page.address().then(setLink);
        },
        threadKey,
        newThread,
      }}
    >
      {children}
    </ChatContext.Provider>
  );
};

export const useChat = () => {
  const context = useContext(ChatContext);
  if (!context) throw new Error("useChat must be used within a ChatProvider");
  return context;
};
