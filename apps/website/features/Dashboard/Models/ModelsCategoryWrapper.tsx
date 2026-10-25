import { cn } from "@/lib/utils";
import { ReactNode } from "react";

type ModelsCategoryWrapperProps = {
  children: ReactNode;
  title: string;
  icon: ReactNode;
  count: number;
  className?: string;
};

const ModelsCategoryWrapper = ({
  children,
  title,
  icon,
  count,
  className,
}: ModelsCategoryWrapperProps) => {
  return (
    <div className="w-full">
      <div className={cn("flex items-center gap-2", className)}>
        {icon}
        <p className="text-sm font-semibold">{title}</p>
        <p className="text-xs text-white/20">({count})</p>
      </div>
      <div className="py-2 flex flex-wrap gap-2">{children}</div>
    </div>
  );
};

export default ModelsCategoryWrapper;
