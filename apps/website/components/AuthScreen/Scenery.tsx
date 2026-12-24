"use client";

import { useEffect, useRef } from "react";
import { startScenery } from "../../../desktop/ui/scenery.js";

/** The moving scene of Asc Desktop. The page around it takes the colors of each scene. */
export default function Scenery({ className }: { className: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    return startScenery(element, {
      folder: "/scenes/",
      onScene: (name) => {
        element.parentElement!.dataset.theme = name;
      },
    });
  }, []);
  return <div ref={host} className={className} />;
}
