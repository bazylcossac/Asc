"use client";

import useGetUserKeybindings from "@/hooks/useGetUserKeybindings";
import SettingsKeybindingsInput from "./SettingsKeybindingsInput";

// TODO: PRZETESTOWAC FLOW UPDATOWANIA KEYBINDINGS

const SettingsKeybindings = () => {
  const { extension, popup } = useGetUserKeybindings();

  return (
    <div className="bg-neutral-900 p-3 rounded-md">
      <p className="font-semibold pb-2">Keybinding</p>
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <p className="text-sm font-semibold">Extension usage:</p>
          <SettingsKeybindingsInput value={extension} type="extension" />
        </div>
        <div className="flex items-center gap-2">
          <p className="text-sm font-semibold">Extension popup: </p>
          <SettingsKeybindingsInput value={popup} type="popup" />
        </div>
      </div>
    </div>
  );
};
export default SettingsKeybindings;
