import { ReactNode } from "react";
import { ReportType } from "../types";
import { cn } from "@/lib/utils";
import { useContactForm } from "../providers/ContactFormProvider";

type ContactReportTypeProps = {
  icon: ReactNode;
  type: ReportType;
  title: string;
  className?: string;
};

const ContactReportType = ({
  icon,
  type,
  title,
  className,
}: ContactReportTypeProps) => {
  const { setValue, watch } = useContactForm();

  const selectedReportType = watch("reportType");

  return (
    <div
      className={cn(
        "rounded-md border border-neutral-800 bg-neutral-900 p-2 md:p-3 flex items-center justify-start cursor-pointer gap-2",
        className,
        {
          "bg-neutral-800 transition": type === selectedReportType,
        }
      )}
      onClick={() => {
        setValue("reportType", type);
      }}
    >
      {icon}
      <p className="font-semibold text-xs md:text-sm">{title}</p>
    </div>
  );
};

export default ContactReportType;
