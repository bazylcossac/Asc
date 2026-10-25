import { cn } from "@/lib/utils";
import Link from "next/link";
import { ReactNode } from "react";

type NavbarItemProps = {
  title: string;
  icon: ReactNode;
  href: string;
  current: boolean;
};

const NavbarItem = ({ title, icon, href, current }: NavbarItemProps) => {
  return (
    <Link
      href={href}
      className={cn(
        "flex items-center transition gap-2 hover:bg-white/10 hover:text-white/60 px-2 py-1 rounded-md text-neutral-600 text-sm font-semibold ",
        {
          "text-blue-400 bg-blue-600/20": current,
        }
      )}
    >
      {icon} {title}
    </Link>
  );
};

export default NavbarItem;
