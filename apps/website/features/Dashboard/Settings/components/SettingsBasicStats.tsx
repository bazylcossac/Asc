"use client";

import { Progress } from "@/components/ui/progress";
import OverviewStatsBox from "../../Overview/components/OverviewStatsBox";
import { Cpu, Crown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";

const SettingsBasicStats = () => {
  const router = useRouter();

  return (
    <div className="bg-neutral-900 p-3 rounded-md">
      <p className="font-semibold pb-2">Your usage</p>
      <div className="grid grid-cols-3 gap-4">
        <OverviewStatsBox className="col-start-1 col-end-2">
          <div className="flex flex-col justify-between h-full">
            <div>
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white/80">Credits</h2>
                <Cpu size={15} />
              </div>
              <p className="text-xs text-white/30">742 / 1000</p>
            </div>

            <Progress
              max={100}
              value={74}
              barColor="bg-white/40"
              className=""
            />
          </div>
        </OverviewStatsBox>

        <OverviewStatsBox className="col-start-2 col-end-3">
          <div className="flex flex-col justify-between h-full">
            <div>
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white/80">
                  Premium Credits
                </h2>
                <Crown size={15} className="text-blue-400/70" />
              </div>
              <p className="text-xs text-white/30">742 / 1000</p>
            </div>
            <Progress max={100} value={92} barColor="bg-blue-400/70" />
          </div>
        </OverviewStatsBox>

        <OverviewStatsBox className="col-start-3 col-end-4">
          <div className="flex flex-col h-full justify-between">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs bg-white text-black inline px-2 py-1 rounded-lg font-semibold">
                Pro Plan
              </h2>
              <p className="text-white/70 text-xs">Renew at 14/03/2026</p>
            </div>
            <div className="flex gap-2">
              <Button
                size="xs"
                className="flex-1 text-xs"
                variant="secondary"
                onClick={() => router.push("/dashboard/settings")}
              >
                Manage
              </Button>
              <Button size="xs" className="flex-1 text-xs">
                Buy credits
              </Button>
            </div>
          </div>
        </OverviewStatsBox>
      </div>
    </div>
  );
};

export default SettingsBasicStats;
