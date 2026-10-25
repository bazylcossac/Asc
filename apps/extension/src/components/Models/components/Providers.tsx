import { Label } from "@/components/ui/label";
import ProvidersSelect from "./ProvidersSelect";

const Porivders = () => {
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label className="text-sm text-neutral-300">Provider</Label>
        <ProvidersSelect />
      </div>
    </div>
  );
};

export default Porivders;
