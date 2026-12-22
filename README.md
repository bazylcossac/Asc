<p align="center">
  <img src="docs/assets/asc-icon.png" alt="Asc icon" width="112" height="112">
</p>

<h1 align="center">Asc</h1>

<p align="center">Capture part of your screen or a web page and ask AI about it.</p>

- **Desktop.** Use a keyboard shortcut to capture part of your screen and start a Codex conversation on Windows, macOS, or Linux.
- **Chrome extension.** Select an area of a web page and ask a question without leaving the tab.

[Setup and builds](apps/desktop/README.md) · [GitHub Actions downloads](https://github.com/bazylcossac/Asc/actions/workflows/asc-builds.yml)

## Local development

Install Bun, copy each app's `.env.example` to `.env`, and configure the required services. Run these commands from the repo root.

```sh
bun install
bun run dev
```

Load `apps/extension/dist` as an unpacked extension at `chrome://extensions`. See the [database setup guide](docs/database-migrations.md) for migrations.
