import { useAttachments } from "@/components/Providers/AttachmentsProvider";
import { cn } from "@/lib/utils";

import { v4 as uuidv4 } from "uuid";

const AttachCurrentWebsite = () => {
  const { addAttachment, hasAttachedWebsite } = useAttachments();

  return (
    <button
      className={cn(
        "rounded-md  bg-transparent hover:bg-neutral-700/50 transition text-neutral-400 hover:text-white w-10 h-10 flex items-center justify-center cursor-pointer flex-shrink-0",
        {
          "bg-neutral-700 transition": hasAttachedWebsite,
        },
      )}
      title="Attach this website"
      onClick={() =>
        addAttachment({
          type: "link",
          attachment: { link: window.location.href, id: uuidv4() },
        })
      }
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="size-4"
      >
        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
      </svg>
    </button>
  );
};

export default AttachCurrentWebsite;
