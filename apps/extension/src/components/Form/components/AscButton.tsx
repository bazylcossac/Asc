import { cn } from "../../../lib/utils";
import { useAppContext } from "../../Providers/AppProvider";
import { useFormContext } from "../providers/FormProvider";

const AscButton = () => {
  const { isCapturing } = useAppContext();
  const { question, handleAskQuestion, stop } = useFormContext();

  if (stop)
    return (
      <button
        onClick={(event) => {
          if (event.nativeEvent.isTrusted) stop();
        }}
        className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-md text-white transition hover:bg-neutral-700/50"
        title="Stop"
        aria-label="Stop"
      >
        <span className="h-3.5 w-3.5 rounded-sm bg-current" />
      </button>
    );

  return (
    <button
      onClick={(event) => {
        if (!event.nativeEvent.isTrusted) return;
        handleAskQuestion();
      }}
      className={cn(
        "rounded-md bg-transparent hover:bg-neutral-700/50 transition text-white font-semibold w-10 h-10 flex items-center justify-center cursor-pointer",
        {
          "text-neutral-600 cursor-not-allowed hover:bg-transparent":
            isCapturing || !question.trim(),
        },
      )}
      disabled={isCapturing || !question.trim()}
      title="Run"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="currentColor"
        className="w-5 h-5"
      >
        <path d="M8 5v14l11-7z" />
      </svg>
    </button>
  );
};

export default AscButton;
