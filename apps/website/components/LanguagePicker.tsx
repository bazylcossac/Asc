"use client";

import { ChevronDown, Languages } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { languageCookie } from "@/lang/cookie";
import { useLanguage } from "@/lang/LanguageProvider";
import { languages } from "../../desktop/ui/i18n.js";

/** The dashboard and the sign-in pages use the same choice. */
export default function LanguagePicker({ className }: { className?: string }) {
  const { language, t } = useLanguage();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <label className={className} title={t("Language")}>
      <Languages size={17} aria-hidden="true" />
      <ChevronDown size={13} aria-hidden="true" />
      <select
        aria-label={t("Language")}
        value={language}
        disabled={pending}
        onChange={(event) => {
          document.cookie = languageCookie(event.target.value);
          startTransition(() => router.refresh());
        }}
      >
        {Object.entries(languages).map(([code, name]) => (
          <option key={code} value={code} lang={code}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}
