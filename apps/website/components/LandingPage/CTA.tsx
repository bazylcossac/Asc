import { Button } from "./Button";

export async function CTA() {
  "use cache";

  return (
    <section className="w-full px-4 py-20">
      <div className="mx-auto max-w-2xl">
        <div className="rounded-2xl border border-gray-800 bg-gray-900/30 p-12 text-center backdrop-blur-sm">
          <h2 className="mb-4 text-4xl font-bold text-white">
            Ready to start?
          </h2>
          <p className="mb-8 text-gray-400">
            Add the extension to Chrome and start using the power of AI right
            now
          </p>
          <Button variant="primary">Add to chrome </Button>
          <p className="mt-4 text-sm text-gray-500">
            Works with Chrome and other Chromium-based browsers
          </p>
        </div>
      </div>
    </section>
  );
}
