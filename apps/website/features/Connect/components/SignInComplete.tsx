"use client";

import { useEffect, useRef, useState } from "react";
import { notifyExtensionSignedIn } from "@/utils/extension-client";

export default function SignInComplete({ returnTo }: { returnTo: string }) {
  const notified = useRef(false);
  const [status, setStatus] = useState(
    "Signed in. Notifying the Asc extension…",
  );
  useEffect(() => {
    if (notified.current) return;
    notified.current = true;
    // Notification never contains a cookie, provider token, email or user ID.
    void notifyExtensionSignedIn()
      .catch(() =>
        setStatus(
          "Signed in. The extension was not detected; you can connect it later.",
        ),
      )
      .finally(() => window.location.replace(returnTo));
  }, [returnTo]);
  return (
    <main className="min-h-screen flex flex-col items-center justify-center gap-4 p-6">
      <p role="status">{status}</p>
      <a href={returnTo} className="underline">
        Continue to Asc
      </a>
    </main>
  );
}
