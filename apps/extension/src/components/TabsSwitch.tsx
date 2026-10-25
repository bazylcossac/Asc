import type { Dispatch, SetStateAction } from "react";
import { cn } from "../lib/utils";

type TabsSwitchProps = {
  selectedTab: "credentials" | "providers";
  setSelectedTab: Dispatch<SetStateAction<"providers" | "credentials">>;
};

const TabsSwitch = ({ selectedTab, setSelectedTab }: TabsSwitchProps) => {
  return (
    <div className="flex items-center gap-6 mb-6 border-b border-neutral-700">
      <div
        className={cn(
          "text-neutral-500 cursor-pointer hover:text-white/80 transition pb-3 relative",
          {
            "text-white": selectedTab === "providers",
          },
        )}
        onClick={() => setSelectedTab("providers")}
      >
        <p className="font-medium text-sm">Model</p>
        {selectedTab === "providers" && (
          <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-white" />
        )}
      </div>
      <div
        className={cn(
          "text-neutral-500 cursor-pointer hover:text-white/80 transition pb-3 relative",
          {
            "text-white": selectedTab === "credentials",
          },
        )}
        onClick={() => setSelectedTab("credentials")}
      >
        <p className="font-medium text-sm">API Key</p>
        {selectedTab === "credentials" && (
          <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-white" />
        )}
      </div>
    </div>
  );
};

export default TabsSwitch;
