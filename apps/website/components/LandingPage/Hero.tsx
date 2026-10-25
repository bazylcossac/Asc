import { MoveRight, Sparkles } from "lucide-react";
import { Button } from "../ui/button";

export async function Hero() {
  "use cache";

  return (
    <section className="relative w-full px-4 pt-32 pb-20 text-center">
      <div className="mx-auto max-w-4xl">
        <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-blue-500/30 bg-blue-500/10 px-4 py-1.5 text-sm text-blue-400">
          <span className="text-blue-500">
            <Sparkles size={18} />
          </span>{" "}
          Powered by AI
        </div>
        <h1 className="mb-6 text-5xl font-bold tracking-tight text-white md:text-6xl">
          Ask AI about anything
          <br />
          on your screen
        </h1>

        <p className="mb-8 text-lg text-gray-400">
          Select any part of your screen and ask a question. AI will analyze the
          image
          <br />
          and respond in seconds.
        </p>

        <div className="flex items-center justify-center gap-4">
          <Button className="flex items-center gap-2">
            {" "}
            Add to Chrome <MoveRight />
          </Button>
          <Button variant="secondary">Learn More</Button>
        </div>

        <div className="mt-16 rounded-lg border border-gray-800 bg-gray-900/50 p-6 backdrop-blur-sm">
          <div className="mb-3 flex gap-2">
            <div className="h-3 w-3 rounded-full bg-red-500"></div>
            <div className="h-3 w-3 rounded-full bg-yellow-500"></div>
            <div className="h-3 w-3 rounded-full bg-green-500"></div>
          </div>
          <div className="flex h-64 items-center justify-center rounded bg-gray-800/50">
            <div className="text-gray-600">
              <svg
                className="h-24 w-24"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={1.5}
                  d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z"
                />
              </svg>
            </div>
          </div>
        </div>
      </div>

      <div className="absolute bottom-0 right-1/4 h-96 w-96 rounded-full bg-purple-600/20 blur-[120px]"></div>
      <div className="absolute top-32 left-1/4 h-96 w-96 rounded-full bg-blue-600/20 blur-[120px]"></div>
    </section>
  );
}
