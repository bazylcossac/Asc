import {
  Construction,
  BarChart3,
  MessageSquare,
  Users,
  Zap,
} from "lucide-react";

const PageInBuilding = () => {
  return (
    <div className="w-full h-full relative overflow-hidden">
      <div className="absolute inset-0 blur-sm opacity-30 p-8 space-y-4">
        <div className="grid grid-cols-3 gap-4">
          <div className="bg-neutral-800 rounded-lg p-6 h-32 flex items-center justify-center">
            <BarChart3 size={40} className="text-neutral-600" />
          </div>
          <div className="bg-neutral-800 rounded-lg p-6 h-32 flex items-center justify-center">
            <MessageSquare size={40} className="text-neutral-600" />
          </div>
          <div className="bg-neutral-800 rounded-lg p-6 h-32 flex items-center justify-center">
            <Users size={40} className="text-neutral-600" />
          </div>
        </div>

        <div className="bg-neutral-800 rounded-lg p-6 h-48">
          <div className="flex gap-2 mb-4">
            <div className="w-3 h-3 rounded-full bg-neutral-600"></div>
            <div className="w-3 h-3 rounded-full bg-neutral-600"></div>
            <div className="w-3 h-3 rounded-full bg-neutral-600"></div>
          </div>
          <div className="space-y-2">
            <div className="h-4 bg-neutral-700 rounded w-3/4"></div>
            <div className="h-4 bg-neutral-700 rounded w-full"></div>
            <div className="h-4 bg-neutral-700 rounded w-5/6"></div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div className="bg-neutral-800 rounded-lg p-6 h-40">
            <Zap size={30} className="text-neutral-600 mb-2" />
            <div className="space-y-2">
              <div className="h-3 bg-neutral-700 rounded w-2/3"></div>
              <div className="h-3 bg-neutral-700 rounded w-full"></div>
              <div className="h-3 bg-neutral-700 rounded w-4/5"></div>
            </div>
          </div>
          <div className="bg-neutral-800 rounded-lg p-6 h-40">
            <div className="space-y-2">
              <div className="h-3 bg-neutral-700 rounded w-3/4"></div>
              <div className="h-3 bg-neutral-700 rounded w-full"></div>
              <div className="h-3 bg-neutral-700 rounded w-2/3"></div>
              <div className="h-3 bg-neutral-700 rounded w-5/6"></div>
            </div>
          </div>
        </div>
      </div>

      {/* Centered content */}
      <div className="relative z-10 w-full h-full flex flex-col items-center justify-center gap-2">
        <Construction size={30} className="text-yellow-600" />
        <h2 className="text-md font-semibold">Page coming soon!</h2>
      </div>
    </div>
  );
};

export default PageInBuilding;
