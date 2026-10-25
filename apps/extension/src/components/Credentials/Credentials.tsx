import { useState } from "react";
import { Label } from "../ui/label";
import { Input } from "../ui/input";

const Credentials = () => {
  const [showKey, setShowKey] = useState(false);

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <svg
            className="w-4 h-4 text-white"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z"
            />
          </svg>
          <Label className="text-sm text-neutral-300">API Key</Label>
        </div>
        <div className="relative">
          <Input
            style={{ borderRadius: "0.5rem" }}
            type={showKey ? "text" : "password"}
            className="bg-[#0f0f0f] border-neutral-700 h-10 pr-10"
            placeholder="sk-..."
            onKeyDown={(e) => e.stopPropagation()}
            onKeyUp={(e) => e.stopPropagation()}
            onKeyPress={(e) => e.stopPropagation()}
          />
          <button
            onClick={() => setShowKey(!showKey)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-white"
          >
            <svg
              className="w-5 h-5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              {showKey ? (
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21"
                />
              ) : (
                <>
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                  />
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"
                  />
                </>
              )}
            </svg>
          </button>
        </div>
        <p className="text-xs text-neutral-500">
          Your key is stored locally in your browser.
        </p>
        <p className="text-xs text-neutral-500">
          If automatic connection failed, you can paste Setup Token here
        </p>
      </div>

      <div className="flex gap-3 pt-2">
        <button
          style={{ borderRadius: "0.5rem" }}
          className="cursor-pointer flex-1 bg-white hover:bg-white/80 text-black font-semibold py-2.5 rounded-lg transition"
        >
          Save
        </button>
        <button
          style={{ borderRadius: "0.5rem" }}
          className="cursor-pointer px-6 bg-neutral-700 hover:bg-neutral-600 text-white py-2.5 rounded-lg transition"
        >
          Cancel
        </button>
      </div>
    </div>
  );
};

export default Credentials;
