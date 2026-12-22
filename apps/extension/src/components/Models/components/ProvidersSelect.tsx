import { isProvider, type Provider } from "@asc/contracts";
import { useFormContext } from "@/components/Form/providers/FormProvider";
import { cn } from "@/lib/utils";

const NAMES: Record<Provider, string> = {
  asc: "Asc",
  codex: "Codex · this computer",
  claude: "Claude Code · this computer",
};

const ProvidersSelect = ({ className }: { className?: string }) => {
  const { preferences, chooseProvider, isPending } = useFormContext();
  const providers: Provider[] = preferences.desktop
    ? ["asc", "codex", "claude"]
    : ["asc"];

  return (
    <select
      aria-label="Answer with"
      value={preferences.provider}
      disabled={isPending}
      onChange={(event) => {
        const { value } = event.target;
        if (event.nativeEvent.isTrusted && isProvider(value))
          chooseProvider(value);
      }}
      className={cn(
        "h-10 shrink-0 rounded-md bg-neutral-800 px-3 text-sm text-white hover:bg-neutral-700 disabled:opacity-50",
        className,
      )}
    >
      {providers.map((provider) => (
        <option key={provider} value={provider}>
          {NAMES[provider]}
        </option>
      ))}
    </select>
  );
};

export default ProvidersSelect;
