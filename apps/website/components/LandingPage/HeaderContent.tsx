import { Sparkles } from "lucide-react";
import Link from "next/link";

const HeaderContent = () => {
  return (
    <header className="bg-black/50 rounded-lg px-20 py-6 w-[80%] mx-auto flex items-center justify-between sticky top-5 backdrop-blur-sm z-50">
      <div className="flex gap-2 items-center">
        <Sparkles className="text-blue-300" size={18} />
        <p className="font-semibold text-sm">Asc, AI Screen Assistant</p>
      </div>
      <Link
        className="text-xs cursor-pointer text-white/70 hover:text-white transition"
        href="/pricing"
      >
        Pricing
      </Link>
      <Link
        className="text-xs cursor-pointer text-white/70 hover:text-white transition"
        href="/dashboard"
      >
        Dashboard
      </Link>
    </header>
  );
};

export default HeaderContent;
