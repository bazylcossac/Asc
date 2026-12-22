import ProvidersSelect from "./ProvidersSelect";
import { useFormContext } from "@/components/Form/providers/FormProvider";

const Providers = () => {
  const { preferences } = useFormContext();
  return (
    <div className="space-y-2">
      <p className="text-sm text-neutral-300">Answer with</p>
      <ProvidersSelect className="w-full" />
      {!preferences.desktop && (
        <p className="text-sm text-neutral-400">
          To use Codex or Claude Code on this computer, turn on Asc Desktop in
          account settings.
        </p>
      )}
    </div>
  );
};

export default Providers;
