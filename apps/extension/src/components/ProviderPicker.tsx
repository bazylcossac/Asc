import { useId, useRef } from "react";
import type { Provider } from "@asc/contracts";
import { PROVIDER_NAMES } from "@/lib/providers";
import { Icon } from "./Icon";
import { useAccount } from "./Providers/AccountProvider";
import { useChat } from "./Providers/ChatProvider";

const NOTES: Record<Provider, string> = {
  asc: "Online",
  codex: "This computer",
  claude: "This computer",
};

const ProviderPicker = () => {
  const { preferences, chooseProvider, openAccount } = useAccount();
  const { isPending } = useChat();
  // Each chat on the page has a menu of its own.
  const menuId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const providers: Provider[] = preferences.desktop
    ? ["asc", "codex", "claude"]
    : ["asc"];

  /** Above the button, or under it when there is no room. */
  const place = () => {
    const panel = menu.current;
    const box = trigger.current?.getBoundingClientRect();
    if (!panel || !box) return;
    const above = box.top - panel.offsetHeight - 8;
    const left = Math.min(box.left, window.innerWidth - panel.offsetWidth - 8);
    panel.style.left = `${Math.max(8, left)}px`;
    panel.style.top = `${above >= 8 ? above : box.bottom + 6}px`;
    panel.style.transformOrigin = above >= 8 ? "20px 100%" : "20px 0";
  };

  return (
    <>
      <button
        ref={trigger}
        id="model-trigger"
        className="picker"
        type="button"
        popoverTarget={menuId}
        aria-haspopup="menu"
        title="Answer with"
        disabled={isPending}
      >
        <Icon
          name={preferences.provider}
          className={`icon logo ${preferences.provider}`}
        />
        <span>{PROVIDER_NAMES[preferences.provider]}</span>
        <Icon name="down" />
      </button>
      <div
        ref={menu}
        id={menuId}
        className="popup"
        popover="auto"
        role="menu"
        aria-label="Answer with"
        onBeforeToggle={(event) => {
          // A closed menu has no size yet.
          if (event.newState === "open") requestAnimationFrame(place);
        }}
      >
        <div className="popup-title">Answer with</div>
        {providers.map((provider) => (
          <button
            key={provider}
            className="option-main"
            type="button"
            role="menuitemradio"
            aria-checked={provider === preferences.provider}
            onClick={(event) => {
              if (!event.nativeEvent.isTrusted) return;
              menu.current?.hidePopover();
              if (provider !== preferences.provider) chooseProvider(provider);
            }}
          >
            <Icon name={provider} className={`icon logo ${provider}`} />
            <span className="option-name">{PROVIDER_NAMES[provider]}</span>
            <span className="option-note">{NOTES[provider]}</span>
            {provider === preferences.provider && <Icon name="check" />}
          </button>
        ))}
        <hr />
        <button
          className="option-main"
          type="button"
          role="menuitem"
          onClick={(event) => {
            if (!event.nativeEvent.isTrusted) return;
            menu.current?.hidePopover();
            openAccount();
          }}
        >
          <Icon name="settings" />
          <span className="option-name">
            {preferences.desktop
              ? "Extension settings"
              : "Use Codex or Claude Code…"}
          </span>
        </button>
      </div>
    </>
  );
};

export default ProviderPicker;
