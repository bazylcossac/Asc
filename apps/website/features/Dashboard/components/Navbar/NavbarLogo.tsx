import { Sparkles } from "lucide-react";

const NavbarLogo = () => {
  return (
    <div className="flex items-center text-xs md:text-sm font-semibold text-white/90 px-2 pt-4 flex gap-2">
      <Sparkles className="text-blue-400" size={16} />
      <h2>Asc Dashboard</h2>
    </div>
  );
};

export default NavbarLogo;
