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
