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

W trybie Asc Desktop pytanie może zawierać jeden obraz PNG lub JPEG. Kolejne pytania trafiają do tej samej rozmowy i pojawiają się w historii aplikacji. Nowa rozmowa zaczyna się od modelu domyślnego ustawionego w Asc Desktop lub w dashboardzie, a bez niego od ostatnio używanego. W trybie **Asc** model wybiera serwer.

Drugi przełącznik, **Use Asc Desktop in the dashboard**, pozwala [dashboardowi na stronie Asc](../website/README.md#dashboard) czytać i zmieniać wątki zapisane na tym komputerze oraz pytać Codexa i Claude Code. Jest domyślnie wyłączony i wymaga pierwszego. Wyłączenie od razu rozłącza otwarte strony.

## Okienko na stronie

Okienko wygląda i działa jak nakładka Asc Desktop. Otwiera się obok zaznaczenia, można je przeciągnąć za górny pasek i zwinąć do małego paska. Esc zamyka je, a w trakcie odpowiedzi zwija. Strona pod spodem pozostaje dostępna. Kolejne użycie **Alt+V** dodaje następny fragment do tej samej rozmowy albo otwiera następne okienko, zależnie od ustawienia **When a chat is already open** na koncie.

Miejsca okienek też pochodzą z konta (**Where a chat opens** w dashboardzie lub Asc Desktop). Wtyczka rysuje w obrębie strony, więc stosuje położenie miejsca do okna strony, a numer ekranu pomija. Bez zalogowania okienko otwiera się obok zaznaczenia.

Style, ikony i Markdown pochodzą wprost z `apps/desktop/ui`. Dołącza je `desktopParts` w `build-settings.ts`, więc po zmianie wyglądu apki wystarczy zbudować rozszerzenie. Różnice potrzebne na stronie są w `src/window.css`. Motyw pochodzi z konta Asc, a bez zalogowanego rozszerzenia jest ciemny.

## Skróty

**Alt+V** zaznacza fragment, a **Alt+Shift+V** otwiera ustawienia na stronie. Skrótami zarządza Chrome, więc strona ich nie przechwyci, a zajęty skrót pozostaje nieprzypisany. Zmienisz je w `chrome://extensions/shortcuts`. Strona ustawień rozszerzenia ostrzega o braku skrótu i o konflikcie ze skrótem Asc Desktop. Esc działa w Asc tylko wtedy, gdy Asc jest otwarte.

## ID rozszerzenia

Asc Desktop przyjmuje połączenia od ID `gcmebpjgfidbjbfoonndogehpaojbnmj`. Build ma je po ustawieniu `VITE_ASC_EXTENSION_KEY` z `.env.example`. Inne ID, np. z Chrome Web Store, dodaj do zmiennej `ASC_EXTENSION_IDS` podczas budowania lub uruchamiania Asc Desktop.

Konfiguracja i ograniczenia integracji: [README monorepo](../../README.md).
