export async function HowItWorks() {
  "use cache";

  const steps = [
    {
      number: "01",
      title: "Install extension",
      description: "Add the extension to Chrome with one click",
    },
    {
      number: "02",
      title: "Configure API",
      description: "Enter your API key (OpenAI, Claude, Gemini)",
    },
    {
      number: "03",
      title: "Select & ask",
      description: "Select screen area and ask AI a question",
    },
  ];

  return (
    <section className="relative w-full px-4 py-20">
      <div className="mx-auto max-w-6xl">
        <div className="mb-12 text-center">
          <h2 className="mb-3 text-4xl font-bold text-white">How it works?</h2>
          <p className="text-gray-400">Simple as 1, 2, 3</p>
        </div>

        <div className="grid gap-8 md:grid-cols-3">
          {steps.map((step, index) => (
            <div key={index} className="text-center">
              <div className="mb-6 text-6xl font-bold text-white/60">
                {step.number}
              </div>
              <h3 className="mb-3 text-xl font-semibold text-white">
                {step.title}
              </h3>
              <p className="text-gray-400">{step.description}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="absolute bottom-0 right-1/4 h-96 w-96 rounded-full bg-purple-600/20 blur-[120px]"></div>
      <div className="absolute top-32 left-1/4 h-96 w-96 rounded-full bg-blue-600/20 blur-[120px]"></div>
    </section>
  );
}
