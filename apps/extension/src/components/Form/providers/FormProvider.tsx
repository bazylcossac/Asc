import type { FileAttachmentTypes, LinkAttachment, Message } from "@/lib/types";
import {
  createContext,
  useContext,
  useState,
  type PropsWithChildren,
} from "react";
import { useAppContext } from "../../Providers/AppProvider";
import { api } from "@/lib/messaging";
import { useAttachments } from "../../Providers/AttachmentsProvider";
import type { DescribeRequest, DescribeResponse } from "@asc/contracts";

type FormContextType = {
  question: string;
  setQuestion: (question: string) => void;
  messages: Message[];
  setMessages: (messages: Message[] | ((prev: Message[]) => Message[])) => void;
  handleAskQuestion: () => void;
  handleClose: () => void;
};

const FormContext = createContext<FormContextType | null>(null);

export const FormProvider = ({ children }: PropsWithChildren) => {
  const {
    selectedArea,
    setIsOverlayVisible,
    setSelectedArea,
    setCapturedImage,
    capturedImage,
  } = useAppContext();

  const { attachments } = useAttachments();

  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [isPending, setIsPending] = useState(false);

  const handleAskQuestion = async () => {
    const query = question.trim();
    if (!query || !selectedArea || !capturedImage || isPending) return;

    const userMessage: Message = {
      id: `user-${Date.now()}`,
      role: "user",
      content: query,
      timestamp: Date.now(),
    };

    setMessages((prev) => [...prev, userMessage]);

    // Show a pending assistant message while the JSON request completes.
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

    console.log(
      `[FormProvider] Sending ${imageUrls.length} images${websiteUrl ? ` and website: ${websiteUrl}` : ""}`,
    );

    try {
      const request: DescribeRequest = { query, imageUrls, websiteUrl };
      const response = await api.post<DescribeResponse>("/openrouter/describe", request);
      setMessages((prev) => prev.map((msg) => msg.id === assistantId
        ? { ...msg, content: response.message.content, isPending: false }
        : msg));
    } catch (error) {
      console.error("[FormProvider] Request failed:", error);
      setMessages((prev) => prev.map((msg) => msg.id === assistantId
        ? { ...msg, content: "Error: Failed to get response. Please try again.", isPending: false }
        : msg));
    } finally {
      setIsPending(false);
    }
  };

  const handleClose = () => {
    setIsOverlayVisible(false);
    setSelectedArea(null);
    setQuestion("");
    setCapturedImage(null);
    setMessages([]);
  };

  return (
    <FormContext.Provider
      value={{
        question,
        setQuestion,
        messages,
        setMessages,
        handleAskQuestion,
        handleClose,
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
