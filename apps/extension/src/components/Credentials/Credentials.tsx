import { useState, type FormEvent } from "react";
import { Eye, EyeOff, KeyRound } from "lucide-react";
import { Label } from "../ui/label";
import { Input } from "../ui/input";
import { useAppContext } from "../Providers/AppProvider";
import { connectWithSetupToken } from "@/lib/connection";

const Credentials = () => {
  const [showToken, setShowToken] = useState(false);
  const [setupToken, setSetupToken] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const { setIsPopupVisible } = useAppContext();

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!setupToken.trim() || isSaving) return;
    setIsSaving(true);
    setError("");
    setConnected(false);
    try {
      await connectWithSetupToken(setupToken);
      setSetupToken("");
      setConnected(true);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not connect to Asc.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-4">
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-white" />
          <Label htmlFor="setup-token" className="text-sm text-neutral-300">Setup token</Label>
        </div>
        <div className="relative">
          <Input
            id="setup-token"
            type={showToken ? "text" : "password"}
            value={setupToken}
            onChange={(event) => {
              setSetupToken(event.target.value);
              setError("");
              setConnected(false);
            }}
            className="bg-[#0f0f0f] border-neutral-700 h-10 pr-10 rounded-lg"
            placeholder="Paste your setup token"
            autoComplete="off"
            disabled={isSaving}
            onKeyDown={(event) => event.stopPropagation()}
            onKeyUp={(event) => event.stopPropagation()}
          />
          <button
            type="button"
            onClick={() => setShowToken(!showToken)}
            aria-label={showToken ? "Hide setup token" : "Show setup token"}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-white"
          >
            {showToken ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
          </button>
        </div>
        <p className="text-xs text-neutral-500">
          If automatic connection failed, paste a fresh setup token from the Asc website.
          Your connection is saved locally in this browser.
        </p>
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
        {connected && <p role="status" className="text-sm text-emerald-400">Connected to Asc.</p>}
      </div>
      <div className="flex gap-3 pt-2">
        <button
          type="submit"
          disabled={isSaving || !setupToken.trim()}
          className="cursor-pointer flex-1 bg-white hover:bg-white/80 disabled:opacity-50 disabled:cursor-not-allowed text-black font-semibold py-2.5 rounded-lg transition"
        >
          {isSaving ? "Connecting…" : "Save"}
        </button>
        <button
          type="button"
          disabled={isSaving}
          onClick={() => {
            setSetupToken("");
            setIsPopupVisible(false);
          }}
          className="cursor-pointer px-6 bg-neutral-700 hover:bg-neutral-600 text-white py-2.5 rounded-lg transition"
        >
          Cancel
        </button>
      </div>
    </form>
  );
};

export default Credentials;
