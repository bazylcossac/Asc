/**
 * The window on a page uses the styles, icons and Markdown of Asc Desktop from apps/desktop/ui.
 * That code asks its app for these two commands. Import this file before it.
 */
const commands: Record<string, (args: Record<string, string>) => unknown> = {
  open_link({ url }) {
    if (/^https?:\/\//i.test(url)) window.open(url, "_blank", "noopener");
  },
  // Private values stay in Asc Desktop, so a copy keeps their placeholders.
  fill_secrets: ({ text }) => text,
};

Object.assign(window, {
  __TAURI__: {
    core: {
      invoke: async (command: string, args: Record<string, string>) =>
        commands[command]?.(args),
    },
  },
});

/** A page can forbid the clipboard to all of its frames. The old way works there after a click. */
const write = navigator.clipboard?.writeText.bind(navigator.clipboard);
if (write)
  navigator.clipboard.writeText = (text) =>
    write(text).catch((error: unknown) => {
      const fill = (event: ClipboardEvent) => {
        event.preventDefault();
        event.stopImmediatePropagation();
        event.clipboardData?.setData("text/plain", text);
      };
      document.addEventListener("copy", fill, { capture: true, once: true });
      const copied = document.execCommand("copy");
      document.removeEventListener("copy", fill, true);
      if (!copied) throw error;
    });
