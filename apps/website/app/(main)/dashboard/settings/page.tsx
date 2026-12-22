"use client";

import SettingsBasicStats from "@/features/Dashboard/Settings/components/SettingsBasicStats";
import SettingsCheckConnect from "@/features/Dashboard/Settings/components/SettingsCheckConnect";
import SettingsKeybindings from "@/features/Dashboard/Settings/components/SettingsKeybindings";
import SettingsPaymentHistory from "@/features/Dashboard/Settings/components/SettingsPaymentHistory";
import SettingsSessions from "@/features/Dashboard/Settings/components/SettingsSessions";

export default function SettingsPage() {
  return (
    <div className="p-4 max-w-250 space-y-4 animate-fade-in">
      <SettingsBasicStats />
      <SettingsCheckConnect />
      <SettingsSessions />
      <SettingsKeybindings />
      <SettingsPaymentHistory />
    </div>
  );
}
