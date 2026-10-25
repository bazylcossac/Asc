import { Textarea } from "@/components/ui/textarea";
import { useContactForm } from "../providers/ContactFormProvider";
import { Controller } from "react-hook-form";

const ContactMessage = () => {
  const { control } = useContactForm();

  return (
    <div className="pt-4">
      <p className="font-semibold text-sm pb-2">Message:</p>
      <Controller
        name="message"
        control={control}
        render={(props) => (
          <Textarea
            {...props}
            className="h-[150px] resize-none bg-neutral-900"
          />
        )}
      />
    </div>
  );
};

export default ContactMessage;
