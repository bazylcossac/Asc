import { Box, Send, Settings } from "lucide-react";

const OverviewMiddleSection = () => {
  return (
    <div className="row-start-2 col-start-1 col-end-4">
      <div className="grid grid-cols-4 py-4 gap-4 h-[400px]">
        <div className="col-start-1 col-end-4 border border-neutral-900 p-2 bg-background rounded-md">
          Stats
        </div>
        <div className="border border-neutral-900 p-2 bg-background rounded-md flex flex-col gap-2">
          <h2 className="font-semibold">Quick Actions</h2>
          <div className="cursor-pointer hover:bg-neutral-900 transition flex items-center justify-center gap-2 p-2 bg-secondary rounded-md">
            <Box size={17} />
            <p className="text-white/80 font-semibold">Browse models</p>
          </div>
          <div className="cursor-pointer hover:bg-neutral-900 transition flex items-center justify-center gap-2 p-2 bg-secondary rounded-md">
            <Settings size={17} />
            <p className="text-white/80 font-semibold">Settings</p>
          </div>
          <div className="cursor-pointer hover:bg-neutral-900 transition flex items-center justify-center gap-2 p-2 bg-secondary rounded-md">
            <Send size={17} />
            <p className="text-white/80 font-semibold">Contact us</p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default OverviewMiddleSection;
