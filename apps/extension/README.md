# Rozszerzenie Asc

React + Vite, Chrome Manifest V3. Uruchamiaj polecenia z katalogu głównego monorepo:

```sh
bun run dev:extension
bun run build:extension
```

Załaduj `apps/extension/dist` w `chrome://extensions` jako rozpakowane rozszerzenie. Watch przebudowuje service worker, content script i interfejs; po zmianach odśwież rozszerzenie i kartę przeglądarki.

`VITE_PROXY_BASE_URL` w `.env` ustawia adres backendu. Wspólny protokół ze stroną pochodzi z `@asc/contracts`.

Konfiguracja i ograniczenia integracji: [README monorepo](../../README.md).
