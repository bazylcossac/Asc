"use client";

import { usePathname } from "next/navigation";
import { DashboardHeaderTitles } from "../../utils";

const DashboardHeader = () => {
  const pathname = usePathname();

  const currentHeaderContent = DashboardHeaderTitles[pathname];

  return (
    <header className="h-[75px] w-full bg-background border-b border-neutral-900 px-6 flex flex-col justify-center">
      <h2 className="font-semibold">{currentHeaderContent?.title}</h2>
      <p className="text-xs text-white/20">
        {currentHeaderContent?.description}
      </p>
    </header>
  );
};

export default DashboardHeader;
