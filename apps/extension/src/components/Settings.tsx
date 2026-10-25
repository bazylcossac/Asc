import { useState } from "react";
import Credentials from "./Credentials/Credentials";
import Providers from "./Models/components/Providers";
import TabsSwitch from "./TabsSwitch";

const Settings = () => {
  const [selectedTab, setSelectedTab] = useState<"providers" | "credentials">(
    "providers",
  );

  return (
    <>
      <div className="fixed bg-black/50 h-screen w-screen top-0 left-0 z-[9999]" />
      <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-[10000] w-[550px]">
        <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-neutral-900/90 backdrop-blur-xl shadow-[0_18px_60px_rgba(0,0,0,0.6)] p-6 text-white">
          <div
            className="absolute -left-24 -top-16 h-48 w-48 rounded-full bg-indigo-500/15 blur-3xl animate-pulse"
            aria-hidden
          />
          <div
            className="absolute -right-10 top-6 h-32 w-32 rounded-full bg-emerald-400/20 blur-3xl animate-pulse"
            aria-hidden
            style={{ animationDelay: "0.3s" }}
          />
          <div
            className="absolute bottom-0 left-1/3 h-24 w-24 rounded-full bg-cyan-400/10 blur-3xl animate-pulse"
            aria-hidden
            style={{ animationDelay: "0.6s" }}
          />

          <div className="relative z-10 flex items-center gap-2 mb-6">
            <svg
              className="w-6 h-6 text-white"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
              />
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
              />
            </svg>
            <h2 className="text-xl font-bold">Settings</h2>
          </div>

          <div className="relative z-10">
            <TabsSwitch
              selectedTab={selectedTab}
              setSelectedTab={setSelectedTab}
            />

            {selectedTab === "providers" && <Providers />}
            {selectedTab === "credentials" && <Credentials />}
          </div>
        </div>
      </div>
    </>
  );
};

export default Settings;
