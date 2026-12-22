import { RPC } from "@asc/contracts";
import { extensionRequest } from "@/lib/rpc-client";
import { useState } from "react";

export default function Credentials() {
  const [error, setError] = useState("");
  return (
    <div className="space-y-4">
      <p className="text-sm text-neutral-300">
        Manage your account on the private Asc extension page.
      </p>
      <button
        className="rounded-lg bg-blue-600 px-4 py-2"
        onClick={async (event) => {
          if (!event.nativeEvent.isTrusted) return;
          try {
            await extensionRequest(RPC.OPEN_CONNECTION);
          } catch {
            setError("Open the Asc toolbar icon to manage your account.");
          }
        }}
      >
        Open account settings
      </button>
      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
