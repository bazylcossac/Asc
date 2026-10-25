"use client";

import ConnectMain from "@/features/Connect/components/ConnectMain";
import { Link2 } from "lucide-react";

const ConnectPage = () => {
  return (
    <div className="relative min-h-screen flex items-center justify-center">
      <div className="w-full max-w-md">
        <div className="rounded-2xl border border-gray-800 bg-gray-900/50 p-8 backdrop-blur-sm text-center">
          <div className="mb-6 flex justify-center">
            <div className="rounded-full bg-blue-900/10 p-4 border-2 border-blue-500">
              <Link2 className="h-12 w-12 text-blue-500" />
            </div>
          </div>
          <ConnectMain />
        </div>
      </div>
    </div>
  );
};

export default ConnectPage;
