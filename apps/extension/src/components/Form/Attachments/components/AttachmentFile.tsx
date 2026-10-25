import { useAttachments } from "@/components/Providers/AttachmentsProvider";
import type { FileAttachmentTypes } from "@/lib/types";
import { Trash } from "lucide-react";
import { useState } from "react";

const AttachmentFile = ({ fileName, id }: FileAttachmentTypes) => {
  const [deleteVisible, setDeleteVisible] = useState(false);
  const { removeFile } = useAttachments();

  return (
    <div
      onMouseEnter={() => setDeleteVisible(true)}
      onMouseLeave={() => setDeleteVisible(false)}
      className="flex px-2 flex-row items-center gap-2 text-[10px] p-2 text-white font-semibold rounded-md bg-neutral-900 border border-neutral-600"
    >
      <p className="max-w-25 truncate">{fileName}</p>
      {deleteVisible && (
        <div
          className="transition-opacity duration-300 opacity-100 cursor-pointer"
          onClick={() => removeFile(id)}
        >
          <Trash className="text-red-500" size={12} />
        </div>
      )}
    </div>
  );
};

export default AttachmentFile;
