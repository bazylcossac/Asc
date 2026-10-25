import type { PropsWithChildren } from "react";

const FormWrapper = ({ children }: PropsWithChildren) => {
  return (
    <div className="fixed inset-x-0 bottom-0 z-[10001] pointer-events-none">
      <div className="mx-auto max-w-4xl px-4 pb-4">
        <div className="relative rounded-lg border border-neutral-700 bg-[#1e1e1e] shadow-2xl pointer-events-auto">
          <div className="flex items-center gap-0 p-1">{children}</div>
        </div>
      </div>
    </div>
  );
};

export default FormWrapper;
