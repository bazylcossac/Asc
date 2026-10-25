import type { LinkAttachment } from "@/lib/types";
import { Link } from "lucide-react";

const AttachmentLink = ({ link }: LinkAttachment) => {
  return (
    <div
      title={link}
      className="flex items-center gap-2 text-[10px] p-2 text-white font-semibold rounded-md bg-neutral-900 border border-neutral-600"
    >
      <Link size={11} />
      Attached this website
    </div>
  );
};

export default AttachmentLink;
