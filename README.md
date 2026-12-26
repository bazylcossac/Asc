<p align="center">
  <img src="docs/assets/asc-icon.png" alt="Asc icon" width="112" height="112">
</p>

<h1 align="center">Asc</h1>

<p align="center">
  Stuck on something? Capture that part of your screen and ask AI to explain it.<br>
  Works with the Codex or Claude Code account you already have.
</p>

<p align="center">
  <a href="https://github.com/bazylcossac/Asc/releases">Download</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#features">Features</a> ·
  <a href="#chrome-extension">Chrome extension</a> ·
  <a href="#development">Development</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/macOS-13%2B-1f6f54" alt="macOS 13 or newer">
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-1f6f54" alt="Windows 10 and 11">
  <img src="https://img.shields.io/badge/Linux-x64-1f6f54" alt="Linux x64">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-1f6f54" alt="MIT license"></a>
</p>

<p align="center">
  <a href="https://cdn.jsdelivr.net/gh/bazylcossac/Asc@d2b68ab/docs/assets/video/asc-demo.mp4"><img src="docs/assets/video/asc-demo.webp" alt="A short film: Asc explains a formula, makes a quiz, answers in four chats at once, and works on a web page in Chrome" width="420"></a><br>
  <a href="https://cdn.jsdelivr.net/gh/bazylcossac/Asc@d2b68ab/docs/assets/video/asc-demo.mp4">Watch with sound</a> (37 seconds)
</p>

![The Asc chat next to lecture notes, explaining what a derivative is in simple words](docs/assets/screenshots/hero.webp)

## How it works

Hold <kbd>Cmd</kbd> on macOS or <kbd>Ctrl</kbd> on Windows for a second. <kbd>Cmd/Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>9</kbd> does the same, also on Linux with X11.

<table>
  <tr>
    <td width="50%"><img src="docs/assets/screenshots/capture.webp" alt="A frame around a graph and a formula in lecture notes, with the rest of the screen dimmed"></td>
    <td width="50%"><img src="docs/assets/screenshots/ask.webp" alt="The chat next to the captured region, with three suggested questions"></td>
  </tr>
  <tr>
    <td valign="top"><b>1. Select a region.</b> Drag over anything on your screen. <kbd>Esc</kbd> cancels.</td>
    <td valign="top"><b>2. Ask.</b> A small chat opens next to it. Type a question or click a suggested one.</td>
  </tr>
</table>

The answer appears in the same chat, over the app you are using. Ask about a formula, a chart, a text in another language, or an error message. Capture again to add another screenshot, or continue the thread in the Asc window.

## Features

### All your threads in one window

Search every message, pin a thread, or snooze it until later. The panel on the right collects the screenshots of the open thread.

![The Asc window with a list of threads, a conversation about supply and demand, and its screenshots](docs/assets/screenshots/desktop.webp)

### Questions and limits

<table>
  <tr>
    <td width="45%"><img src="docs/assets/screenshots/question.webp" alt="The model asks what a quiz on derivatives should cover and lists three answers"></td>
    <td width="55%"><img src="docs/assets/screenshots/limits.webp" alt="The remaining session and weekly limits of Codex and Claude Code"></td>
  </tr>
  <tr>
    <td valign="top"><b>The model can ask you back.</b> Pick an answer with a click or a number key, or type your own.</td>
    <td valign="top"><b>See what is left of your plan.</b> Asc shows the limits of both accounts and when they reset.</td>
  </tr>
</table>

### Ten themes

Dark, light, and eight landscapes, each with its own app icon.

![Asc in the Aurora, Sunset, Coast and light themes](docs/assets/screenshots/themes.webp)

### And more

- **Dictation.** Press <kbd>Cmd</kbd>+<kbd>D</kbd> and speak instead of typing. macOS only.
- **Several chats at once.** Choose **Open another chat** in the settings, then switch between chats with <kbd>Tab</kbd>.
- **Models and effort.** Choose any model your CLI offers and how long it should think.
- **Tokens and cost.** Every reply shows its model and time. The Asc window adds tokens and an estimated cost.

## Install Asc Desktop

1. Download Asc from [Releases](https://github.com/bazylcossac/Asc/releases).

   | System | File |
   | --- | --- |
   | macOS 13 or newer, Apple silicon or Intel | `.dmg` |
   | Windows 10 or 11, x64 | `-setup.exe` |
   | Linux x64 | `.deb` or `.AppImage` |

2. Open Asc, go to **Settings → Providers**, and choose **Sign in** next to Codex or Claude Code. **Install** adds the official CLI if you do not have it yet.

The packages have no Apple or Microsoft certificate yet, so your system may warn you when you first open one. On macOS, close the warning, then choose **System Settings → Privacy & Security → Open Anyway**. On Windows, choose **More info → Run anyway**.

## Privacy

- Your threads and screenshots are saved on your computer.
- A screenshot goes to Codex or Claude Code when you attach it to a new thread, so a small model can suggest questions. Turn off **Settings → Suggest questions** to send it only with your message.
- The model in Asc cannot run commands or read your files.

## Chrome extension

Press <kbd>Alt</kbd>+<kbd>V</kbd>, select part of a web page, and ask about it without leaving the tab. The extension uses an Asc account, or Asc Desktop on the same computer with no Asc account. [More about the extension](apps/extension/README.md)

The dashboard on the Asc website can show the same threads and ask Codex or Claude Code through the extension and Asc Desktop. This is off until you turn on **Use Asc Desktop in the dashboard** in the extension. [More about the dashboard](apps/website/README.md#dashboard)

## Development

| Folder | What it is |
| --- | --- |
| [`apps/desktop`](apps/desktop/README.md) | Asc Desktop, in Rust with Tauri 2 |
| [`apps/extension`](apps/extension/README.md) | Chrome extension, in React with Vite |
| [`apps/website`](apps/website/README.md) | Website and accounts, in Next.js |
| [`apps/proxy`](apps/proxy/README.md) | API for the extension, in Hono on Bun |

**Asc Desktop** needs Rust, Bun, and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```sh
cd apps/desktop
bunx @tauri-apps/cli@2.13.1 dev
```

**The website, API, and extension** need Bun and PostgreSQL. Copy `.env.example` to `.env` in each of the three folders and fill it in, then run these commands from the repo root. The [database guide](docs/database-migrations.md) covers migrations.

```sh
bun install
bun run dev
```

Then load `apps/extension/dist` as an unpacked extension at `chrome://extensions`.

## License

[MIT](LICENSE)
