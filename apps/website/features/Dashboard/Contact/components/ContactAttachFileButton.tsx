import { Button } from "@/components/LandingPage/Button";
import { FilePlus } from "lucide-react";

const ContactAttachFileButton = () => {
  return (
    <Button className="mt-2 text-xs flex items-center gap-2 px-4 py-1">
      <FilePlus size={14} />
      Attach File
    </Button>
  );
};
export default ContactAttachFileButton;
