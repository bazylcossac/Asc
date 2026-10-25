"use client";

import DashboardHeader from "@/features/Dashboard/components/Header/DashboardHeader";
import Navbar from "@/features/Dashboard/components/Navbar/Navbar";
import { EXTENSION_MESSAGES } from "@/globals/globals";
import { sendMessage } from "@/utils/post-message";
import { PropsWithChildren, useEffect } from "react";

const DashboardLayout = ({ children }: PropsWithChildren) => {
  useEffect(() => {
    sendMessage({
      messageType: EXTENSION_MESSAGES.USER.USER_SETTINGS,
    });
  }, []);

  return (
    <div className="grid grod-cols-[1fr] md:grid-cols-[200px_1fr] grid-rows-[auto_1fr] h-screen w-screen gap-0">
      <Navbar />
      <DashboardHeader />
      <div className="md:row-start-2 md:col-start-2 md:col-end-3">
        {children}
      </div>
    </div>
  );
};

export default DashboardLayout;
