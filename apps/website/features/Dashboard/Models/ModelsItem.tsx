import { Crown } from "lucide-react";

type ModelsItemProps = {
  model: string;
  modelCompany: string;
  modelDescription: string;
  costsPremium: boolean;
};

const ModelsItem = ({
  model,
  modelCompany,
  modelDescription,
  costsPremium,
}: ModelsItemProps) => {
  return (
    <div className="bg-neutral-900 rounded-md p-3 min-w-55 max-w-64 flex-1">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <p className="text-sm font-semibold">{model}</p>
          {costsPremium && <Crown size={14} className="text-blue-400/70" />}
        </div>
        {costsPremium && (
          <span className="text-xs text-blue-400/70 font-semibold">
            Premium Tokens
          </span>
        )}
      </div>
      <p className="text-xs text-white/30 mb-2">{modelCompany}</p>
      <p className="text-xs text-gray-400">{modelDescription}</p>
    </div>
  );
};

export default ModelsItem;
