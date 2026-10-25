// import { object, enum as zodEnum } from "zod/mini";

export type SelectedArea = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type CapturedImage = {
  dataUrl: string;
  blob: Blob;
  fileName: string;
};

export type SelectionBox = {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
};

export type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: number;
  image?: string;
  isStreaming?: boolean;
};

export type AttachmentType = "file" | "link";

export type Attachment = {
  type: AttachmentType;
  attachment: FileAttachmentTypes | LinkAttachment;
};

export type LinkAttachment = { link: string; id: string };

export type FileAttachmentTypes = {
  dataUrl: string;
  fileName: string;
  id: string;
};

export type AttachmentsType = Attachment[];

// schema dla zalcznikow
// const AttachmentType = zodEnum(["IMAGE", "", "OTHER"]);
// const Attachment = object({
//   id: object().string(),
//   fileName: object().string(),
//   url: object().string().url(),
// });
