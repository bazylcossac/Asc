"use client";

import OverviewStatsBox from "./OverviewStatsBox";
import { Progress } from "@/components/ui/progress";
import { Activity, Cpu, Crown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";

const OverviewStatsGrid = () => {
  const router = useRouter();

  return (
    <div className="row-start-0 col-start-1 col-end-4">
      <div className="grid grid-cols-4 gap-4 grid-rows-2 lg:grid-rows-1">
        <OverviewStatsBox className="row-start-1 col-start-1 col-end-3 lg:row-start-1 lg:col-start-1 lg:col-end-2">
          <div className="flex flex-col justify-between h-full">
            <div>
              <div className="flex flex-col gap-2">
                <div className="p-1 bg-yellow-400/10 rounded-md w-fit">
                  <Activity size={15} className="text-yellow-500" />
                </div>
                <h2 className="text-sm font-semibold text-white/80">
                  Total queries this month
                </h2>
              </div>
              <p className="text-lg pt-1 text-white/70 font-semibold">742</p>
            </div>
          </div>
        </OverviewStatsBox>

        <OverviewStatsBox className="row-start-1 col-start-3 col-end-5 lg:row-start-1 lg:col-start-2 lg:col-end-3">
          <div className="flex flex-col justify-between h-full">
            <div>
              <div className="flex flex-col gap-2">
                <div className="p-1 bg-green-400/10 rounded-md w-fit">
                  <Cpu size={15} className="text-green-500" />
                </div>
                <h2 className="text-sm font-semibold text-white/80">Credits</h2>
              </div>
              <p className="text-xs text-white/30">742 / 1000</p>
            </div>

            <Progress
              max={100}
              value={74}
              barColor="bg-green-500/70"
              className="mt-1"
            />
          </div>
        </OverviewStatsBox>

        <OverviewStatsBox className="row-start-2 col-start-1 col-end-3 lg:row-start-1 lg:col-start-3 lg:col-end-4">
          <div className="flex flex-col justify-between h-full">
            <div>
              <div className="flex flex-col gap-2">
                <div className="p-1 bg-blue-400/10 rounded-md w-fit">
                  <Crown size={15} className="text-blue-400/70" />
                </div>
                <h2 className="text-sm font-semibold text-white/80">
                  Premium Credits
                </h2>
              </div>
              <p className="text-xs text-white/30">742 / 1000</p>
            </div>
            <Progress
              max={100}
              value={92}
              barColor="bg-blue-500/70"
              className="mt-1"
            />
          </div>
        </OverviewStatsBox>

        <OverviewStatsBox className="row-start-2 col-start-3 col-end-5 lg:row-start-1 lg:col-start-4 lg:col-end-5">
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

export default OverviewStatsGrid;
