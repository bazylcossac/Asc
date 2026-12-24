import { useEffect } from "react";
import { isProvider, type Provider } from "@asc/contracts";
import { PROVIDER_NAMES } from "@/lib/providers";
import { Brand, IconButton } from "./Icon";
import { useAppContext } from "./Providers/AppProvider";
import { useChat } from "./Providers/ChatProvider";

const Settings = () => {
  const { closeSettings, notice } = useAppContext();
  const { preferences, chooseProvider, isPending, openAccount } = useChat();
  const providers: Provider[] = preferences.desktop
    ? ["asc", "codex", "claude"]
    : ["asc"];

  // The page still has the focus, so Escape has to be caught before it.
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (!event.isTrusted || event.isComposing || event.key !== "Escape")
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      closeSettings();
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [closeSettings]);

  return (
    <div className="card-place centered">
      <div className="shell collapsed" role="dialog" aria-label="Asc settings">
        <header className="titlebar">
          <Brand />
          <h1>Settings</h1>
          <div className="drag-space" />
          <IconButton
            icon="close"
            label="Close"
            title="Close (Esc)"
            onClick={closeSettings}
          />
        </header>
        <div className="settings-body">
          <div className="card">
            <div className="setting">
              <label htmlFor="answer-with">
                <strong>Answer with</strong>
                <span>
                  {preferences.desktop
                    ? "Asc answers online. The others run on this computer."
                    : "Asc Desktop adds Codex and Claude Code from this computer."}
                </span>
              </label>
              <select
                id="answer-with"
                value={preferences.provider}
                disabled={isPending}
                onChange={(event) => {
                  const { value } = event.target;
                  if (event.nativeEvent.isTrusted && isProvider(value))
                    chooseProvider(value);
                }}
              >
                {providers.map((provider) => (
                  <option key={provider} value={provider}>
                    {PROVIDER_NAMES[provider]}
                  </option>
                ))}
              </select>
            </div>
            <div className="setting">
              <span>
                <strong>Account, Asc Desktop and shortcuts</strong>
                <span>They open on a private page of the extension.</span>
              </span>
              <button
                className="button secondary"
                type="button"
                onClick={(event) => {
                  if (event.nativeEvent.isTrusted) openAccount();
                }}
              >
                Open
              </button>
            </div>
          </div>
          {notice && (
            <p className="notice error" role="alert">
              {notice}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

export default Settings;
