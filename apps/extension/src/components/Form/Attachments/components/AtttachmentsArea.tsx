import { useAttachments } from "../../../Providers/AttachmentsProvider";
import AttachmentFile from "./AttachmentFile";
import AttachmentLink from "./AttachmentLink";
import type { FileAttachmentTypes, LinkAttachment } from "@/lib/types";

const AttachmentsArea = () => {
  const { attachments } = useAttachments();

  if (!attachments.length) return null;

  const linkAttachment = attachments.find((a) => a.type === "link");
  const fileAttachments = attachments.filter((a) => a.type === "file");

  return (
    <div>
      <div className="flex flex-row gap-2 items-center">
        {linkAttachment && (
          <>
            <AttachmentLink
              {...(linkAttachment.attachment as LinkAttachment)}
            />
            {fileAttachments.length > 0 && (
              <div className="h-6 w-px bg-neutral-600" />
            )}
          </>
        )}

        {fileAttachments.map(({ attachment }, index) => (
          <AttachmentFile
            key={index}
            {...(attachment as FileAttachmentTypes)}
          />
        ))}
      </div>
    </div>
  );
};

export default AttachmentsArea;
