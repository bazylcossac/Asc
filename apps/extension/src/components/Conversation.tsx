import { useEffect, useRef } from "react";
import { useFormContext } from "./Form/providers/FormProvider";
import { Spinner } from "./ui/spinner";

const Conversation = () => {
  const { messages } = useFormContext();
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  if (messages.length === 0) return null;

  return (
    <div className="fixed inset-x-0 bottom-32 z-[10000] pointer-events-none">
      <div className="mx-auto max-w-4xl px-4 max-h-[60vh] overflow-y-auto pointer-events-auto">
        <div className="space-y-3">
          {messages.map((message) => (
            <div
              key={message.id}
              className={`flex ${
                message.role === "user" ? "justify-end" : "justify-start"
              }`}
            >
              <div
                className={`relative overflow-hidden rounded-xl border backdrop-blur-xl shadow-lg max-w-[85%] ${
                  message.role === "user"
                    ? "border-indigo-400/30 bg-gradient-to-br from-indigo-500/20 to-cyan-500/20"
                    : "border-white/10 bg-neutral-900/90"
                }`}
              >
                <div className="relative z-10 p-3">
                  {message.isStreaming && !message.content ? (
                    <div className="flex items-center gap-2">
                      <Spinner size="sm" className="text-white" />
                    </div>
                  ) : (
                    <p className="text-sm text-white whitespace-pre-wrap break-words">
                      {message.content}
                      {message.isStreaming && message.content && (
                        <span className="inline-block w-1.5 h-4 ml-1 bg-white animate-pulse" />
                      )}
                    </p>
                  )}
                </div>
                {message.role === "user" && (
                  <>
                    <div
                      className="absolute -right-6 -top-6 h-20 w-20 rounded-full bg-indigo-400/15 blur-2xl"
                      aria-hidden
                    />
                    <div
                      className="absolute -left-4 -bottom-4 h-16 w-16 rounded-full bg-cyan-400/15 blur-2xl"
                      aria-hidden
                    />
                  </>
                )}
              </div>
            </div>
          ))}
          <div ref={messagesEndRef} />
        </div>
      </div>
    </div>
  );
};

export default Conversation;
