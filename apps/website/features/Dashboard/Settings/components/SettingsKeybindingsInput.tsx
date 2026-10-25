import { Input } from "@/components/ui/input";
import { Check, Eraser, Pencil, X } from "lucide-react";
import KeyBinding from "react-keybinding-component";
import { useEffect, useState } from "react";
import { sendMessage } from "@/utils/post-message";
import { EXTENSION_MESSAGES } from "@/globals/globals";

type SettingsKeybindingsInput = {
  value: string;
  type: "extension" | "popup";
};

const SettingsKeybindingsInput = ({
  value,
  type,
}: SettingsKeybindingsInput) => {
  const [isEditing, setIsEditing] = useState(false);
  const [keybinding, setKeybinding] = useState(value);

  useEffect(() => {
    if (!isEditing) {
      sendMessage({
        messageType: EXTENSION_MESSAGES.USER.USER_SETTINGS_UPDATE,
        payload: {
          [type]: keybinding,
        },
      });
    }
  }, [keybinding, isEditing, type]);

  const handleSave = () => {
    setIsEditing(false);
  };

  const handleClean = () => {
    setKeybinding("");
  };

  const handleExit = () => {
    setIsEditing(false);
    setKeybinding(value);
  };

  return (
    <div className="flex items-center gap-2">
      <Input
        disabled={!isEditing}
        onChange={(e) => setKeybinding(e.target.value)}
        value={keybinding}
        autoFocus={isEditing}
        className="max-w-44 text-center bg-black/40"
      />

      <div className="pl-2">
        {isEditing ? (
          <div className="flex items-center gap-2">
            <Check
              onClick={handleSave}
              size={14}
              className="bg-green-400 size-6 p-1 rounded cursor-pointer hover:bg-green-500 transition"
            />
            <Eraser
              onClick={handleClean}
              size={14}
              className="text-black cursor-pointer size-6 p-1 rounded bg-white hover:bg-white/80 transition"
            />
            <X
              onClick={handleExit}
              size={14}
              className="bg-red-400 size-6 p-1 rounded cursor-pointer hover:bg-red-500 transition ml-1"
            />
            <KeyBinding
              onKey={(e) => {
                console.log("KEYBINDING EVENT", e.keyCode);
                const newKey = keybinding ? `${keybinding}+${e.key}` : e.key;
                setKeybinding(newKey);
              }}
            />
          </div>
        ) : (
          <Pencil
            onClick={() => setIsEditing(true)}
            size={14}
            className="bg-blue-400 size-6 p-1 rounded cursor-pointer hover:bg-blue-500 transition"
          />
        )}
      </div>
    </div>
  );
};
export default SettingsKeybindingsInput;
