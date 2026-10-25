"use client";

import { PropsWithChildren } from "react";
import { FormProvider, useForm, useFormContext } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ContactFormTypes, ContactSchema } from "../types";

const ContactFormProvider = ({ children }: PropsWithChildren) => {
  const methods = useForm({
    resolver: zodResolver(ContactSchema),
  });

  return <FormProvider {...methods}>{children}</FormProvider>;
};

export default ContactFormProvider;

export const useContactForm = () => useFormContext<ContactFormTypes>();
