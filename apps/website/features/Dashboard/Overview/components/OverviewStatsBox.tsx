import { cn } from "@/lib/utils";
import { PropsWithChildren } from "react";

type OverviewStatsBoxProps = {
  className?: string;
};

const OverviewStatsBox = ({
  children,
  className,
}: PropsWithChildren<OverviewStatsBoxProps>) => {
  return (
    <div
      className={cn(
        "border border-neutral-900 p-2 bg-secondary rounded-md h-26 md:h-28 ",
        className,
      )}
    >
      <div className="p-1 h-full">{children}</div>
    </div>
  );
};

export default OverviewStatsBox;
