import { useAttachments } from "@/components/Providers/AttachmentsProvider";
import { useRef, type ChangeEvent } from "react";
import { toast } from "@/lib/toast";
import { MAX_FILE_SIZE, SUPPORTED_FILE_TYPES } from "@/globals/globals";
import { convertToDataUrl } from "@/lib/utils";
import { v4 as uuidv4 } from "uuid";
import { CirclePlus, Lock } from "lucide-react";

const AddAtachmentButton = () => {
  const { addAttachment, isMaxAttachmentsReached } = useAttachments();

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileUploadClick = () => {
    fileInputRef?.current?.click();
  };

  const handleFileUploadChange = async (e: ChangeEvent<HTMLInputElement>) => {
    e.preventDefault();
    const file = e.target.files![0];

    if (!SUPPORTED_FILE_TYPES.includes(file.type)) {
      toast.error("Unsupported file type!");
      return;
    }

    if (file.size > MAX_FILE_SIZE) {
      toast.error("File is too large! Max: 5MB.");
      return;
    }
    // TODO: add s3 upload logic

    const result = await convertToDataUrl(file);

    if (!result) {
      toast.error("Failed to upload file!");
      return;
    }

    addAttachment({
      type: "file",
      attachment: {
        dataUrl: result as string,
        fileName: file.name,
        id: uuidv4(),
      },
    });
  };

  return (
    <button
      onClick={handleFileUploadClick}
      className="rounded-md bg-transparent hover:bg-neutral-700/50 transition text-neutral-400 hover:text-white w-10 h-10 flex items-center justify-center cursor-pointer flex-shrink-0"
      title="Add attachment"
      disabled={isMaxAttachmentsReached}
    >
      <input
        type="file"
        className="hidden"
        ref={fileInputRef}
        accept={SUPPORTED_FILE_TYPES.join(", ")}
        onChange={handleFileUploadChange}
      />
      {isMaxAttachmentsReached ? (
        <Lock className="text-neutral-800" size={18} />
      ) : (
        <CirclePlus size={18} />
      )}
    </button>
  );
};

export default AddAtachmentButton;
