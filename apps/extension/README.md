# Rozszerzenie Asc

React + Vite, Chrome Manifest V3. Uruchamiaj polecenia z katalogu głównego monorepo:

```sh
bun run dev:extension
bun run build:extension
```

Załaduj `apps/extension/dist` w `chrome://extensions` jako rozpakowane rozszerzenie. Watch przebudowuje service worker, content script i interfejs; po zmianach odśwież rozszerzenie i kartę przeglądarki.

`VITE_PROXY_BASE_URL` w `.env` ustawia adres backendu. Wspólny protokół ze stroną pochodzi z `@asc/contracts`.

## Dwa sposoby odpowiadania

- **Asc** działa w całości w przeglądarce i wymaga konta Asc. To ustawienie domyślne, także na komputerach z zablokowaną instalacją programów.
- **Asc Desktop** odpowiada przez Codex lub Claude Code na tym samym komputerze i nie wymaga konta Asc. Uruchom raz Asc Desktop, kliknij ikonę rozszerzenia i włącz **Send questions to Asc Desktop**. Chrome zapyta o zgodę na komunikację z aplikacją. Pierwsze połączenie trwa około pół minuty, bo Chrome musi ponownie uruchomić proces rozszerzenia.

W trybie Asc Desktop pytanie może zawierać jeden obraz PNG lub JPEG. Kolejne pytania trafiają do tej samej rozmowy i pojawiają się w historii aplikacji. Rozszerzenie używa modelu ostatnio wybranego w Asc Desktop dla danego dostawcy.

## Skróty

**Alt+V** zaznacza fragment, a **Alt+Shift+V** otwiera ustawienia na stronie. Skrótami zarządza Chrome, więc strona ich nie przechwyci, a zajęty skrót pozostaje nieprzypisany. Zmienisz je w `chrome://extensions/shortcuts`. Strona ustawień rozszerzenia ostrzega o braku skrótu i o konflikcie ze skrótem Asc Desktop. Esc działa w Asc tylko wtedy, gdy Asc jest otwarte.

## ID rozszerzenia

Asc Desktop przyjmuje połączenia od ID `gcmebpjgfidbjbfoonndogehpaojbnmj`. Build ma je po ustawieniu `VITE_ASC_EXTENSION_KEY` z `.env.example`. Inne ID, np. z Chrome Web Store, dodaj do zmiennej `ASC_EXTENSION_IDS` podczas budowania lub uruchamiania Asc Desktop.

Konfiguracja i ograniczenia integracji: [README monorepo](../../README.md).
