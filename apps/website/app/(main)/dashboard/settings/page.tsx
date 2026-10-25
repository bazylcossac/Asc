"use client";

import SettingsBasicStats from "@/features/Dashboard/Settings/components/SettingsBasicStats";
import SettingsCheckConnect from "@/features/Dashboard/Settings/components/SettingsCheckConnect";
import SettingsKeybindings from "@/features/Dashboard/Settings/components/SettingsKeybindings";
import SettingsPaymentHistory from "@/features/Dashboard/Settings/components/SettingsPaymentHistory";
import { EXTENSION_MESSAGES } from "@/globals/globals";
import { SettingsSchema } from "@/store/user";
import useUserStore from "@/store/user/user.bear";
import { createMessageListener } from "@/utils/post-message";
import { useEffect } from "react";
import { toast } from "sonner";

const SettingsPage = () => {
  const setSettings = useUserStore((state) => state.setSettings);

  useEffect(() => {
    const cleanUp = createMessageListener({
      messageType: EXTENSION_MESSAGES.USER.USER_SETTINGS_RESPONSE,
      onMessage: (data) => {
        const settings = data?.payload;
        const safeData = SettingsSchema.safeParse(settings);
        if (!safeData.success) {
          toast.error("Received invalid settings.");
          return;
        }
        setSettings(safeData.data);
        toast.success("Settings updated.");
      },
    });

    return () => {
      cleanUp();
    };
  }, [setSettings]);

  return (
    <div className="p-4 max-w-250 space-y-4 animate-fade-in">
      <SettingsBasicStats />
      <SettingsCheckConnect />
      <SettingsKeybindings />
      <SettingsPaymentHistory />
    </div>
  );
};

export default SettingsPage;
