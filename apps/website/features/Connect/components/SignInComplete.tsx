"use client";

import { useEffect, useRef } from "react";
import { useLanguage } from "@/lang/LanguageProvider";
import { notifyExtensionSignedIn } from "@/utils/extension-client";

export default function SignInComplete({ returnTo }: { returnTo: string }) {
  const notified = useRef(false);
  const { t } = useLanguage();
  useEffect(() => {
    if (notified.current) return;
    notified.current = true;
    // Notification never contains a cookie, provider token, email or user ID. Most browsers
    // have no extension to notify.
    void notifyExtensionSignedIn()
      .catch(() => undefined)
      .finally(() => window.location.replace(returnTo));
  }, [returnTo]);
  return (
    <div className="space-y-4">
      <p role="status">{t("Completing sign-in…")}</p>
      <a href={returnTo} className="underline underline-offset-2">
        {t("Continue to Asc")}
      </a>
    </div>
  );
}
