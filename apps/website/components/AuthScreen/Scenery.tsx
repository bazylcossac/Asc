"use client";

import { useEffect, useRef } from "react";
import { useLanguage } from "@/lang/LanguageProvider";
import { startScenery } from "../../../desktop/ui/scenery.js";

/** The moving scene of Asc Desktop. The page around it takes the colors of each scene. */
export default function Scenery({ className }: { className: string }) {
  const host = useRef<HTMLDivElement>(null);
  const { t } = useLanguage();
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    return startScenery(element, {
      folder: "/scenes/",
      t,
      onScene: (name) => {
        element.parentElement!.dataset.theme = name;
      },
    });
  }, [t]);
  return <div ref={host} className={className} />;
}
