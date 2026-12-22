import type { FileAttachmentTypes, LinkAttachment, Message } from "@/lib/types";
import {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  type PropsWithChildren,
} from "react";
import { useAppContext } from "../../Providers/AppProvider";
import { api } from "@/lib/messaging";
import { useAttachments } from "../../Providers/AttachmentsProvider";
import {
  RpcClientError,
  RPC,
  DEFAULT_PREFERENCES,
  type DescribeRequest,
  type DesktopProvider,
  type Preferences,
  type Provider,
} from "@asc/contracts";
import { extensionRequest } from "@/lib/rpc-client";
import { askDesktop } from "@/lib/desktop-client";

type FormContextType = {
  question: string;
  setQuestion: (question: string) => void;
  messages: Message[];
  setMessages: (messages: Message[] | ((prev: Message[]) => Message[])) => void;
  handleAskQuestion: () => void;
  isPending: boolean;
  /** Set while the answer comes from this computer and can be stopped. */
  stop?: () => void;
  preferences: Preferences;
  chooseProvider: (provider: Provider) => void;
  connectionState: "checking" | "signed_in" | "signed_out" | "unavailable";
  openSignIn: () => Promise<void>;
};

const FormContext = createContext<FormContextType | null>(null);

export const FormProvider = ({ children }: PropsWithChildren) => {
  const { selectedArea, capturedImage, isPopupVisible } = useAppContext();

  const { attachments } = useAttachments();

  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [isPending, setIsPending] = useState(false);
  const [preferences, setPreferences] =
    useState<Preferences>(DEFAULT_PREFERENCES);
  const running = useRef<AbortController>(null);
  /** Asc Desktop keeps the context, so follow-ups send only what is new. */
  const desktopThread = useRef<{
    id: string;
    provider: DesktopProvider;
    sent: Set<string>;
  }>(null);
  const [connectionState, setConnectionState] = useState<
    "checking" | "signed_in" | "signed_out" | "unavailable"
  >("checking");
  const formIsOpen = selectedArea !== null || isPopupVisible;
  useEffect(() => () => running.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    let version = 0;
    const check = () => {
      const current = ++version;
      void extensionRequest(RPC.AUTH_STATUS, undefined, { signal: controller.signal })
        .then((result) => {
          if (!controller.signal.aborted && current === version)
            setConnectionState(result.authenticated ? "signed_in" : "signed_out");
        })
        .catch(() => {
          if (!controller.signal.aborted && current === version)
            setConnectionState("unavailable");
        });
      void extensionRequest(RPC.PREFERENCES, undefined, { signal: controller.signal })
        .then((result) => {
          if (!controller.signal.aborted && current === version)
            setPreferences(result);
        })
        .catch(() => undefined); // Keep the last known choice.
    };
    const visible = () => { if (!document.hidden) check(); };
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", visible);
    return () => {
      controller.abort();
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [formIsOpen]);
  const openSignIn = async () => {
    await extensionRequest(RPC.OPEN_CONNECTION);
  };

  const chooseProvider = (provider: Provider) => {
    void extensionRequest(RPC.SET_PREFERENCES, { provider })
      .then(setPreferences)
      .catch(() => undefined);
  };

  const askOnThisComputer = async (
    provider: DesktopProvider,
    text: string,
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
    const images = [
      { id: "selection", dataUrl: capturedImage!.dataUrl },
      ...attachments
        .filter((item) => item.type === "file")
        .map((item) => item.attachment as FileAttachmentTypes),
    ].filter(({ id }) => !thread.sent.has(id));
    if (images.length > 1)
      throw new Error(
        "Asc Desktop accepts one image per question. Remove the extra attachment and send it with your next question.",
      );
    const image = images[0];
    if (image && !/^data:image\/(png|jpeg);/.test(image.dataUrl))
      throw new Error("Asc Desktop accepts PNG and JPEG images.");
    const answer = await askDesktop(
      { conversationId: thread.id, provider, text, image: image?.dataUrl },
      onText,
      signal,
    );
    if (image) thread.sent.add(image.id);
    return answer;
  };

  const handleAskQuestion = async () => {
    const query = question.trim();
    if (
      !query ||
      !selectedArea ||
      !capturedImage ||
      isPending ||
      (preferences.provider === "asc" && connectionState !== "signed_in")
    )
      return;

    const userMessage: Message = {
      id: `user-${Date.now()}`,
      role: "user",
      content: query,
      timestamp: Date.now(),
    };

    setMessages((prev) => [...prev, userMessage]);

    // Show a pending assistant message until the first text arrives.
    const assistantId = `assistant-${Date.now()}`;
    const assistantMessage: Message = {
      id: assistantId,
      role: "assistant",
      content: "",
      timestamp: Date.now(),
      isPending: true,
    };

    setMessages((prev) => [...prev, assistantMessage]);
    setIsPending(true);
    setQuestion("");

    // Collect all images from attachments
    const imageUrls: string[] = [];

    // Add captured area screenshot
    if (capturedImage?.dataUrl) {
      imageUrls.push(capturedImage.dataUrl);
    }

    // Add file attachments (images)
    attachments.forEach((att) => {
      if (att.type === "file") {
        const fileAttachment = att.attachment as FileAttachmentTypes;
        imageUrls.push(fileAttachment.dataUrl);
      }
    });

    // Get website link if attached
    let websiteUrl: string | undefined;
    const linkAttachment = attachments.find((att) => att.type === "link");
    if (linkAttachment) {
      websiteUrl = (linkAttachment.attachment as LinkAttachment).link;
    }

    let shown = "";
    const showAnswer = (content: string) => {
      shown = content;
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === assistantId ? { ...msg, content, isPending: false } : msg,
        ),
      );
    };
    const controller = new AbortController();
    running.current = controller;
    try {
      if (preferences.provider === "asc") {
        const request: DescribeRequest = { query, imageUrls, websiteUrl };
        showAnswer((await api.describe(request)).message.content);
      } else {
        const text = websiteUrl
          ? `${query}\n\nWebsite reference: ${websiteUrl}`
          : query;
        showAnswer(
          await askOnThisComputer(
            preferences.provider,
            text,
            showAnswer,
            controller.signal,
          ),
        );
      }
    } catch (error) {
      if (error instanceof RpcClientError && error.code === "NOT_CONNECTED")
        setConnectionState("signed_out");
      showAnswer(
        controller.signal.aborted
          ? `${shown}\n\nStopped.`.trim()
          : error instanceof Error
            ? error.message
            : "Error: Failed to get response. Please try again.",
      );
    } finally {
      setIsPending(false);
    }
  };

  return (
    <FormContext.Provider
      value={{
        question,
        setQuestion,
        messages,
        setMessages,
        handleAskQuestion,
        isPending,
        stop:
          isPending && preferences.provider !== "asc"
            ? () => running.current?.abort()
            : undefined,
        preferences,
        chooseProvider,
        connectionState,
        openSignIn,
      }}
    >
      {children}
    </FormContext.Provider>
  );
};

export const useFormContext = () => {
  const context = useContext(FormContext);
  if (!context) {
    throw new Error("useFormContext must be used within a FormProvider");
  }
  return context;
};
