import { Button } from "@/components/ui/button";
import { BadgeCheck } from "lucide-react";

const SettingsCheckConnect = () => {
  return (
    <div className="p-3 bg-neutral-900 rounded-md">
      <p className="pb-2 font-semibold">Connect status:</p>
      <div className="flex items-center gap-2">
        <p className="text-sm font-semibold">Status:</p>
        <span className="flex items-center gap-2 text-sm text-green-400">
          Connected <BadgeCheck size={17} />
        </span>
      </div>
      <Button className="px-2 py-1 text-xs mt-2" variant="secondary">
        Check connection
      </Button>
    </div>
  );
};

export default SettingsCheckConnect;
