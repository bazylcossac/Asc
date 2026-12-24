# Website Asc

## Instalatory na stronie głównej

Przed uruchomieniem lub zbudowaniem strony umieść paczki w lokalnym katalogu `apps/website/public/downloads` albo ustaw publiczne adresy HTTPS w zmiennych środowiskowych. Adres ma pierwszeństwo. Brak pliku i adresu oznacza niedostępny wariant. Po zmianie paczek ponownie zbuduj stronę produkcyjną.

| Plik | Zmienna |
| --- | --- |
| Asc-windows-x64.exe | ASC_WINDOWS_X64_URL |
| Asc-macos-arm64.dmg | ASC_MACOS_ARM64_URL |
| Asc-macos-x64.dmg | ASC_MACOS_X64_URL |
| Asc-linux-x64.AppImage | ASC_LINUX_APPIMAGE_URL |
| Asc-linux-x64.deb | ASC_LINUX_DEB_URL |

## Uruchamianie

Next.js App Router. Z katalogu głównego monorepo:

```sh
bun run dev:website
bun run build:website
bun run --filter @asc/website start
```

Development działa na `http://localhost:3000`. Skopiuj `.env.example` do `.env`, jeśli konfiguracja lokalna nie istnieje. Better Auth korzysta z tej samej bazy PostgreSQL co proxy. Protokół komunikacji z rozszerzeniem pochodzi z `@asc/contracts`.

## Dashboard

`/dashboard` pokazuje interfejs Asc Desktop. Skrypt `scripts/build-dashboard.ts` kopiuje go z `apps/desktop/ui` do `public/dashboard-ui` i podstawia kod przeglądarkowy z `features/Dashboard/web` w miejsce Tauri. Polecenia `dev`, `build` i `typecheck` uruchamiają go same. Po zmianie w `apps/desktop/ui` lub `features/Dashboard/web` przy włączonym `dev` uruchom `bun run dashboard`. Wyniku skryptu nie edytuj.

Strona nie uruchamia programów na komputerze. Łączy się przez rozszerzenie Chrome z Asc Desktop, a ono z Codexem i Claude Code. Do czatu potrzebne są:

1. Chrome, Edge lub Chromium z rozszerzeniem Asc i jego ID w `NEXT_PUBLIC_ASC_EXTENSION_ID`.
2. Zainstalowane Asc Desktop, uruchomione co najmniej raz.
3. Włączone w ustawieniach rozszerzenia **Send questions to Asc Desktop** i **Use Asc Desktop in the dashboard**.

Gdy w przeglądarce nie ma wtyczki, dashboard mówi o tym zamiast czatu oraz w **Settings → Account** i daje przycisk pobierania. Prowadzi on do `/download/extension`, czyli do `asc-extension.zip` z najnowszego wydania na GitHubie, które ma ten plik. Obok są kroki instalacji. Workflow `asc-builds.yml` dodaje plik, gdy repozytorium ma zmienne `ASC_WEB_ORIGIN` i `ASC_PROXY_ORIGIN`. Po publikacji w Chrome Web Store wpisz adres wtyczki do `ASC_EXTENSION_STORE_URL`. Przycisk otworzy wtedy sklep, a kroki znikną. Po dodaniu wtyczki trzeba odświeżyć stronę.

Wątki i zrzuty pozostają na komputerze i nie trafiają na serwer Asc. Dyktowanie, skrót globalny, autostart, ikona, aktualizacje i instalacja CLI są dostępne tylko w Asc Desktop. Skopiowana odpowiedź zawiera znaczniki zamiast prywatnych wartości. Konto i sesje są pod `/dashboard/settings`.

Bez Asc Desktop działają konto, sesje i ustawienia, a zamiast czatu widać informację, że rozszerzenie odpowiada samo. Lista modeli pochodzi z CLI, więc modele domyślne wybierzesz dopiero po połączeniu.

Modele domyślne, motyw, ulubione modele i propozycje pytań są zapisywane na koncie w tabeli `accountSettings`. Bez Asc Desktop strona czyta je i zapisuje bezpośrednio przez `/api/account/settings`. Gdy aplikacja jest połączona, ale niezalogowana, strona wymienia ustawienia między nią a kontem. Zalogowana aplikacja robi to sama. Kod jest w `features/Dashboard/web/settings.ts`.

Dashboard i Asc Desktop to osobne aplikacje. Mogą używać tego samego konta Asc, ale każda loguje się i wylogowuje sama. Logowanie rozpoczęte w Asc Desktop przechodzi przez `/login` i `/connect`, po czym wraca do aplikacji. Nie otwiera dashboardu ani strony konta wtyczki. Rozpoznaje je `isDesktopSignIn` w `utils/extension-client.ts`. Przeglądarka pozostaje po nim zalogowana na stronie Asc.

Pełna instrukcja: [README monorepo](../../README.md). Zachowano dotychczasowe notatki `bugs.md` i `todo.md`.
