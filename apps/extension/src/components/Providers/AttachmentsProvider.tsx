import type { Attachment, AttachmentsType } from "@/lib/types";
import {
  createContext,
  useContext,
  useState,
  type PropsWithChildren,
} from "react";

type AttachmentsContextType = {
  attachments: AttachmentsType;
  addAttachment: (attachment: Attachment) => void;
  hasAttachedWebsite: boolean;
  isMaxAttachmentsReached: boolean;
  removeFile: (fileId: string) => void;
};

const ProviderAttachmentsContext = createContext<AttachmentsContextType | null>(
  null,
);

const AttachmentsProvider = ({ children }: PropsWithChildren) => {
  const [attachments, setAttachments] = useState<AttachmentsType>([]);
  const [hasAttachedWebsite, setHasAttachedWebsite] = useState(false);

  const isMaxAttachmentsReached =
    attachments.filter((att) => att.type !== "link").length >= 3;

  const removeFile = (fileId: string) => {
    setAttachments((prev) =>
      prev.filter((att) => {
        if (att.type === "file") {
          return att.attachment.id !== fileId;
        }
        return true;
      }),
    );
  };

  const addAttachment = (attachment: Attachment) => {
    if (attachment.type === "link") {
      if (hasAttachedWebsite) {
        setAttachments((prev) => prev.filter((att) => att.type !== "link"));
        setHasAttachedWebsite(false);
      } else {
        setAttachments((prev) => [...prev, attachment]);
        setHasAttachedWebsite(true);
      }
    } else {
      setAttachments((prev) => [...prev, attachment]);
    }
  };

  return (
    <ProviderAttachmentsContext.Provider
      value={{
        attachments,
        addAttachment,
        hasAttachedWebsite,
        isMaxAttachmentsReached,
        removeFile,
      }}
    >
      {children}
    </ProviderAttachmentsContext.Provider>
  );
};

export default AttachmentsProvider;

export const useAttachments = () => {
  const context = useContext(ProviderAttachmentsContext);
  if (!context) {
    throw new Error("useAttachments must be used within a AttachmentsProvider");
  }
  return context;
};
