# Asc connector

Lets the [dashboard](../website/README.md#dashboard) chat with Codex and Claude Code on your computer without the extension or Asc Desktop.

A website cannot start a program, so you start this small one from a terminal. It then runs in the background and waits at `127.0.0.1:47614` for the dashboard and starts the CLI you already use, with its own sign-in.

## Use

Copy the command from the dashboard and run it. You need Node.js 20 or newer and Codex or Claude Code.

```sh
node -e "fetch('https://<website>/local.js').then(r=>r.text()).then(t=>…)" https://<website>
```

The line in the dashboard also contains the SHA-256 of the program and runs nothing else. After an update of the website, copy it again.

The dashboard opens and asks once whether to connect this browser. If it asks you to sign in first, open the link from the terminal again afterwards. You can close the terminal. Asc keeps running until you restart the computer or select **Settings → Account and data → Disconnect** in the dashboard. Running the line again replaces the running copy with the newest one.

- `--port 47615` uses another port when this one is taken.
- `--no-open` only prints the link.
- `--foreground` stays in the terminal. `Ctrl+C` disconnects.

## What it keeps

Threads and images stay in one folder, not encrypted and separate from those of Asc Desktop:

| System | Folder |
| --- | --- |
| macOS | `~/Library/Application Support/com.asc.connector` |
| Windows | `%LOCALAPPDATA%\com.asc.connector` |
| Linux | `~/.local/share/com.asc.connector` |

The `token` file lets your browser connect again. Delete it to disconnect every browser.

## What only Asc Desktop does

Screen capture, suggested questions, a queue of messages, questions from the model, private values, and the cost of Codex replies.

## Development

`bun run dashboard` in `apps/website` builds this app into `public/local.js`. The code follows `claude.rs` and `codex.rs` of Asc Desktop, so a change in how a CLI is used belongs in both. [How the connection is protected](../../docs/web-extension-security.md#łącznik-bez-rozszerzenia)
