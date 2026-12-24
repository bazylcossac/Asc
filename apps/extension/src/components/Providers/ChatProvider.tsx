import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";
import {
  DEFAULT_PREFERENCES,
  RPC,
  RpcClientError,
  type DesktopProvider,
  type Preferences,
  type Provider,
} from "@asc/contracts";
import { askDesktop } from "@/lib/desktop-client";
import { api } from "@/lib/messaging";
import { PROVIDER_NAMES } from "@/lib/providers";
import { extensionRequest } from "@/lib/rpc-client";
import type { Message, Picture } from "@/lib/types";
import { MAX_IMAGES, useAppContext } from "./AppProvider";

type ConnectionState = "checking" | "signed_in" | "signed_out" | "unavailable";
type ChatContextType = {
  messages: Message[];
  /** False when the question cannot go out and should stay in the field. */
  ask: (text: string) => boolean;
  isPending: boolean;
  /** Set while the answer comes from this computer and can be stopped. */
  stop?: () => void;
  canAsk: boolean;
  hasLink: boolean;
  toggleLink: () => void;
  preferences: Preferences;
  chooseProvider: (provider: Provider) => void;
  connectionState: ConnectionState;
  openAccount: () => void;
  /** Changes with each new thread. */
  threadKey: number;
  newThread: () => void;
};

const ChatContext = createContext<ChatContextType | null>(null);

export const ChatProvider = ({ children }: PropsWithChildren) => {
  const { isOpen, isSettingsOpen, images, setImages, setNotice } =
    useAppContext();
  const [messages, setMessages] = useState<Message[]>([]);
  const [isPending, setIsPending] = useState(false);
  const [hasLink, setHasLink] = useState(false);
  const [preferences, setPreferences] =
    useState<Preferences>(DEFAULT_PREFERENCES);
  const [connectionState, setConnectionState] =
    useState<ConnectionState>("checking");
  const [threadKey, setThreadKey] = useState(0);
  const running = useRef<AbortController>(null);
  /** Asc Desktop keeps the context, so follow-ups send only what is new. */
  const desktopThread = useRef<{
    id: string;
    provider: DesktopProvider;
    sent: Set<string>;
  }>(null);
  const inUse = isOpen || isSettingsOpen;

  useEffect(() => () => running.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let version = 0;
    const check = () => {
      const current = ++version;
      const latest = () => !signal.aborted && current === version;
      void extensionRequest(RPC.AUTH_STATUS, undefined, { signal })
        .then(({ authenticated }) => {
          if (latest())
            setConnectionState(authenticated ? "signed_in" : "signed_out");
        })
        .catch(() => {
          if (latest()) setConnectionState("unavailable");
        });
      void extensionRequest(RPC.PREFERENCES, undefined, { signal })
        .then((result) => {
          if (latest()) setPreferences(result);
        })
        .catch(() => undefined); // Keep the last known choice.
    };
    const visible = () => {
      if (!document.hidden) check();
    };
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", visible);
    return () => {
      controller.abort();
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [inUse]);

  const newThread = () => {
    running.current?.abort();
    running.current = null;
    desktopThread.current = null;
    setMessages([]);
    setImages(() => []);
    setNotice("");
    setHasLink(false);
    setIsPending(false);
    setThreadKey((key) => key + 1);
  };

  const openAccount = () =>
    void extensionRequest(RPC.OPEN_CONNECTION).catch(() =>
      setNotice("Open the Asc toolbar icon to manage your account."),
    );

  const chooseProvider = (provider: Provider) => {
    setNotice("");
    void extensionRequest(RPC.SET_PREFERENCES, { provider })
      .then(setPreferences)
      .catch(() => setNotice("Could not change the provider."));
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

  const refusal = () => {
    if (provider === "asc") return "";
    if (images.length > 1)
      return "Asc Desktop accepts one image per question. Remove the extra one and send it with your next question.";
    return images.every(({ dataUrl }) => /^data:image\/(png|jpeg);/.test(dataUrl))
      ? ""
      : "Asc Desktop accepts PNG and JPEG images.";
  };

  const ask = (question: string) => {
    const text = question.trim();
    if (!text || !canAsk) return false;
    const reason = refusal();
    setNotice(reason);
    if (!reason) void send(text);
    return !reason;
  };

  const send = async (text: string) => {
    const link = hasLink ? window.location.href : undefined;
    const id = crypto.randomUUID();
    const earlier = messages.flatMap((message) => message.images ?? []);
    const pictures = [...earlier, ...images];
    setMessages((all) => [
      ...all,
      { id: `user-${id}`, role: "user", text, images, link },
      { id, role: "assistant", text: "", name: PROVIDER_NAMES[provider], live: true },
    ]);
    setImages(() => []);
    setHasLink(false);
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
          websiteUrl: link,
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
        setConnectionState("signed_out");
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
        messages,
        ask,
        isPending,
        stop:
          isPending && provider !== "asc"
            ? () => running.current?.abort()
            : undefined,
        canAsk,
        hasLink,
        toggleLink: () => setHasLink((on) => !on),
        preferences,
        chooseProvider,
        connectionState,
        openAccount,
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
