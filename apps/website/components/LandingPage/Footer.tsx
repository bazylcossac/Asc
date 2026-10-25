export async function Footer() {
  "use cache";

  return (
    <footer className="w-full border-t border-gray-800 px-4 py-8">
      <div className="mx-auto flex max-w-6xl items-center justify-between">
        <div className="flex items-center gap-2 text-sm text-gray-400">
          <span className="text-blue-500">🤖</span>
          <span className="font-semibold text-white">
            Asc, Screen Assistant
          </span>
        </div>

        <div className="flex gap-6 text-sm text-gray-400">
          <a href="#" className="hover:text-white transition-colors">
            Privacy
          </a>
          <a href="#" className="hover:text-white transition-colors">
            Terms
          </a>
          <a href="#" className="hover:text-white transition-colors">
            Contact
          </a>
        </div>
      </div>

      <div className="mx-auto mt-4 max-w-6xl text-center text-sm text-gray-600">
        © 2026 Asc, AI Screen Assistant. All rights reserved.
      </div>
    </footer>
  );
}
