"use client";

import { useEffect, useState } from "react";
import { useLanguage } from "@/lang/LanguageProvider";
import {
  detectExtension,
  openExtensionConnection,
} from "@/utils/extension-client";

export default function ConnectionStatus() {
  const { t } = useLanguage();
  const [status, setStatus] = useState("Checking extension installation…");
  const [version, setVersion] = useState("");
  const [installed, setInstalled] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void detectExtension(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setInstalled(true);
        setVersion(result.version);
        setStatus(
          "Asc extension {version} detected. Manage the account in its private connection page.",
        );
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setInstalled(false);
        setStatus(
          "Extension not detected. Install or reload it, then try again. This does not determine your account connection status.",
        );
      });
    return () => controller.abort();
  }, [attempt]);

  return (
    <div className="space-y-3 text-sm">
      <p role="status">{t(status, { version })}</p>
      {installed && (
        <button
          className="rounded-lg bg-blue-600 px-4 py-2"
          onClick={async () => {
            try {
              await openExtensionConnection();
              setStatus(
                "Connection page opened. Complete the connection there.",
              );
            } catch {
              setStatus(
                "Could not open the extension. Use its toolbar icon and try again.",
              );
            }
          }}
        >
          {t("Open extension account")}
        </button>
      )}
      <button
        className="ml-2 rounded-lg border px-4 py-2"
        onClick={() => {
          setStatus("Checking extension installation…");
          setAttempt((value) => value + 1);
        }}
      >
        {t("Check again")}
      </button>
    </div>
  );
}
