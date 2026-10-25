import { Input } from "../../ui/input";
import { useFormContext } from "../providers/FormProvider";

const QuestionInput = () => {
  const { question, setQuestion, handleAskQuestion, handleClose } =
    useFormContext();
  return (
    <Input
      type="text"
      value={question}
      onChange={(e) => setQuestion(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          handleAskQuestion();
        }
        if (e.key === "Escape") {
          e.preventDefault();
          handleClose();
        }
      }}
      onKeyPress={(e) => e.stopPropagation()}
      onKeyUp={(e) => e.stopPropagation()}
      placeholder="How can I help you?"
      className="mx-2 ring-0 bg-neutral-800 outline-none focus:ring-0 focus:outline-none focus-visible:ring-0 border-0 flex-1 text-white px-3 py-2.5 h-10 text-sm placeholder:text-neutral-400"
      autoFocus
    />
  );
};

export default QuestionInput;
