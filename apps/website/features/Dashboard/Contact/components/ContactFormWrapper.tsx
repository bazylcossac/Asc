import { PropsWithChildren } from "react";
import ContactFormProvider from "../providers/ContactFormProvider";

const ContactFormWrapper = ({ children }: PropsWithChildren) => {
  return (
    <div className="p-4">
      <h2 className="font-semibold text-lg">Contact us</h2>
      <p className="text-xs md:text-sm text-white/70">
        Have a question or found a bug? We&apos;re here to help
      </p>
      <div className="mt-10">
        <ContactFormProvider>{children}</ContactFormProvider>
      </div>

      <div className="p-3 bg-neutral-900 mt-4 rounded-md">
        <p className="font-semibold text-white text-sm ">Response Time</p>
        <p className="text-xs text-white/30">
          We typically respond within 24-48 hours. Thank you for your patience!
        </p>
      </div>
    </div>
  );
};
export default ContactFormWrapper;
