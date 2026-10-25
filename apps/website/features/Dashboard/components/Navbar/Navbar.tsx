"use client";

import { Box, Cpu, Send, Settings, History } from "lucide-react";
import NavbarItem from "./NavbarItem";
import NavbarLogo from "./NavbarLogo";
import { usePathname } from "next/navigation";
import { NAVBAR_ROUTES } from "../../utils";
import NavbarUser from "./NavbarUser";

const ICON_SIZE = 18;

const Navbar = () => {
  const pathname = usePathname();

  return (
    <nav className="w-[150px] md:w-[200px] hidden md:flex bg-background row-span-2 border-r border-neutral-900 flex flex-col justify-between">
      <div>
        <div className="flex-1">
          <NavbarLogo />
        </div>
        <div className="my-4 border-t border-neutral-900 space-y-2 p-2">
          <NavbarItem
            title="Overview"
            icon={<Cpu size={ICON_SIZE} />}
            href={NAVBAR_ROUTES.overview}
            current={pathname === NAVBAR_ROUTES.overview}
          />
          <NavbarItem
            title="Models"
            icon={<Box size={ICON_SIZE} />}
            href={NAVBAR_ROUTES.models}
            current={pathname === NAVBAR_ROUTES.models}
          />
          <NavbarItem
            title="Settings"
            icon={<Settings size={ICON_SIZE} />}
            href={NAVBAR_ROUTES.settings}
            current={pathname === NAVBAR_ROUTES.settings}
          />
          <NavbarItem
            title="History"
            icon={<History size={ICON_SIZE} />}
            href={NAVBAR_ROUTES.history}
            current={pathname === NAVBAR_ROUTES.history}
          />
          <NavbarItem
            title="Contact"
            icon={<Send size={ICON_SIZE} />}
            href={NAVBAR_ROUTES.contact}
            current={pathname === NAVBAR_ROUTES.contact}
          />
        </div>
      </div>
      <NavbarUser />
    </nav>
  );
};

export default Navbar;
