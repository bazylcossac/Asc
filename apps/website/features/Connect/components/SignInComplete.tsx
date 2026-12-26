"use client";

import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/lang/LanguageProvider";
import { notifyExtensionSignedIn } from "@/utils/extension-client";

export default function SignInComplete({ returnTo }: { returnTo: string }) {
  const notified = useRef(false);
  const { t } = useLanguage();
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
    <div className="space-y-4">
      <p role="status">{t(status)}</p>
      <a href={returnTo} className="underline underline-offset-2">
        {t("Continue to Asc")}
      </a>
    </div>
  );
}
