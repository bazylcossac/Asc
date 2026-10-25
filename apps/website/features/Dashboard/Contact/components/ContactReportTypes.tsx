import { Bug, Mail, MessageSquare, MessageSquareCode } from "lucide-react";
import ContactReportType from "./ContactReportType";
import { REPORT_TYPES } from "../types";

const ICON_SIZE = 20;

const ContactReportTypes = () => {
  return (
    <div className="grid grid-cols-2 grid-rows-2 gap-2">
      <ContactReportType
        title="Report a Bug"
        icon={<Bug size={ICON_SIZE} className="text-red-400" />}
        type={REPORT_TYPES.BUG}
      />
      <ContactReportType
        title="Get Support"
        icon={<Mail size={ICON_SIZE} className="text-green-400" />}
        type={REPORT_TYPES.GET_SUPPORT}
      />
      <ContactReportType
        icon={<MessageSquareCode className="text-blue-400" size={ICON_SIZE} />}
        title="Request a feature"
        type={REPORT_TYPES.REQUEST_FEATURE}
      />
      <ContactReportType
        icon={<MessageSquare size={ICON_SIZE} />}
        title="Other"
        type={REPORT_TYPES.OTHER}
      />
    </div>
  );
};

export default ContactReportTypes;
