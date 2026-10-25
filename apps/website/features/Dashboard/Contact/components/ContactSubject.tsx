import { Input } from "@/components/ui/input";
import { useContactForm } from "../providers/ContactFormProvider";
import { Controller } from "react-hook-form";

const ContactEmail = () => {
  const { control } = useContactForm();

  return (
    <div className="pt-4">
      <p className="font-semibold text-sm pb-2">Subject:</p>
      <Controller
        name="subject"
        control={control}
        render={(props) => (
          <Input
            className="text-xs md:text-sm placeholder:text-white/20 bg-neutral-900"
            {...props}
            placeholder="Brief description of the issue"
          />
        )}
      />
    </div>
  );
};

export default ContactEmail;
