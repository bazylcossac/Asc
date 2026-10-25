import { Scan, Sparkles, Zap, Lock } from "lucide-react";

export async function Features() {
  "use cache";

  const features = [
    {
      icon: Scan,
      title: "Select any area",
      description:
        "Choose a part of your screen to analyze using an intuitive selection tool",
    },
    {
      icon: Sparkles,
      title: "Ask AI anything",
      description:
        "Ask a question about the selected area - AI will respond instantly",
    },
    {
      icon: Zap,
      title: "Lightning-fast answers",
      description:
        "Get real-time responses powered by the best AI models available",
    },
    {
      icon: Lock,
      title: "Your keys, your control",
      description:
        "All API keys are stored locally - complete privacy and security",
    },
  ];

  return (
    <section className="w-full px-4 py-20">
      <div className="mx-auto max-w-6xl">
        <div className="mb-12 text-center">
          <h2 className="mb-3 text-4xl font-bold text-white">
            Everything you need
          </h2>
          <p className="text-gray-400">Powerful features in one extension</p>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          {features.map((feature, index) => (
            <div
              key={index}
              className="group rounded-xl border border-gray-800 bg-gray-900/30 p-8 backdrop-blur-sm transition-all hover:border-gray-700 hover:bg-gray-900/50"
            >
              <div className="mb-4 text-4xl">
                <div className="bg-blue-800/20 p-2 rounded-lg inline-block">
                  {<feature.icon className="text-blue-300" />}
                </div>
              </div>
              <h3 className="mb-3 text-xl font-semibold text-white">
                {feature.title}
              </h3>
              <p className="text-gray-400">{feature.description}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
