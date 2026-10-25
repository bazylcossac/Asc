"use client";

import ContactAttachFileButton from "@/features/Dashboard/Contact/components/ContactAttachFileButton";
import ContactEmail from "@/features/Dashboard/Contact/components/ContactEmail";
import ContactFormWrapper from "@/features/Dashboard/Contact/components/ContactFormWrapper";
import ContactMessage from "@/features/Dashboard/Contact/components/ContactMessage";
import ContactReportTypes from "@/features/Dashboard/Contact/components/ContactReportTypes";
import ContactSendButton from "@/features/Dashboard/Contact/components/ContactSendButton";
import ContactSubject from "@/features/Dashboard/Contact/components/ContactSubject";

const ContactPage = () => {
  return (
    <div className="max-w-250 animate-fade-in">
      <ContactFormWrapper>
        <ContactReportTypes />
        <ContactEmail />
        <ContactSubject />
        <ContactMessage />
        <ContactAttachFileButton />
        <ContactSendButton />
      </ContactFormWrapper>
    </div>
  );
};

export default ContactPage;
