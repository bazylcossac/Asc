import { Button } from "@/components/ui/button";
import { Send } from "lucide-react";

const ContactSendButton = () => {
  return (
    <Button
      type="submit"
      className="mt-4 w-full bg-blue-500/90 hover:bg-blue-500/60 transition text-white"
    >
      <Send /> Send Message
    </Button>
  );
};

export default ContactSendButton;
