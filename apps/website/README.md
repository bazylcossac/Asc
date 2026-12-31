# Website Asc

## Instalatory na stronie głównej

Domyślnie przycisk prowadzi do `/download/desktop?file=…`. Serwer wybiera najnowsze stabilne [wydanie Asc](https://github.com/bazylcossac/Asc/releases) z instalatorem dla wybranego systemu i architektury. Lista wydań jest odświeżana co godzinę. Gdy API GitHuba nie odpowiada lub brakuje paczki, otworzy się lista wydań. Nowa wersja aplikacji nie wymaga przebudowy strony.

Opcjonalnie można zastąpić pobieranie z GitHuba publicznym adresem HTTPS w zmiennej środowiskowej lub plikiem w `apps/website/public/downloads`. Adres ma pierwszeństwo przed plikiem. Po zmianie tych ustawień ponownie zbuduj stronę produkcyjną.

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

## Języki

Strona i dashboard mają te same języki co Asc Desktop. Bez wyboru decyduje język przeglądarki. Wybór z nagłówka strony głównej i z **Settings → General → Language** w dashboardzie zapisuje ciasteczko `language`, wspólne dla obu.

Słowniki strony są w `lang/`, a kluczem jest angielski tekst. Dashboard używa słowników z `apps/desktop/ui/lang`. Komponent klienta bierze `t` z `useLanguage()`, a strona serwerowa używa `<T>` lub `readTranslator()`. Test `tests/languages.test.ts` sprawdza, czy żadnego tekstu nie brakuje. Dodawanie języka opisuje [README Asc Desktop](../desktop/README.md#języki).

## Dashboard

Dashboard jest na razie ukryty. `redirects` w `next.config.ts` przenosi `/dashboard` i wszystko pod nim na stronę główną, a po zalogowaniu na stronie `safeReturnTo` też prowadzi tam. Aby go przywrócić, usuń to przekierowanie, dopuść `/dashboard` w `safeReturnTo` i dodaj link na stronie głównej. Konto usuwa się teraz w aplikacji, przez `/user/deleteAccount`. Opis jest w [README aplikacji](../desktop/README.md).

`/dashboard` pokazuje interfejs Asc Desktop. Skrypt `scripts/build-dashboard.ts` kopiuje go z `apps/desktop/ui` do `public/dashboard-ui` i podstawia kod przeglądarkowy z `features/Dashboard/web` w miejsce Tauri. Polecenia `dev`, `build` i `typecheck` uruchamiają go same. Po zmianie w `apps/desktop/ui` lub `features/Dashboard/web` przy włączonym `dev` uruchom `bun run dashboard`. Wyniku skryptu nie edytuj.

Strona nie uruchamia programów na komputerze. Do czatu z Codexem i Claude Code prowadzą dwie drogi. Jeśli działają obie, strona używa łącznika.

### Łącznik w terminalu

Wystarczy Node.js 20 lub nowszy oraz zalogowany Codex albo Claude Code. Dashboard prowadzi przez trzy kroki: Claude Code lub Codex, Node.js, wklejenie komendy w terminalu. Teksty i skróty klawiszy zależą od systemu, a kod jest w `features/Dashboard/web/setup.ts`. Strona nie może sprawdzić, czy Node jest zainstalowany, więc pyta o to użytkownika. Przycisk pobierania prowadzi do `/download/node`, czyli do instalatora najnowszej wersji LTS dla macOS lub Windows. W innych systemach otwiera stronę Node.js.

Komenda łącznika:

```sh
node -e "fetch('https://<adres strony>/local.js').then(r=>r.text()).then(t=>…)" https://<adres strony>
```

Pełna komenda zawiera SHA-256 pliku i uruchamia go tylko wtedy, gdy się zgadza. Po wdrożeniu nowej wersji łącznika trzeba ją skopiować ponownie. Składa ją `localCommand` w `features/Dashboard/web/local.ts`.

Komenda pobiera [łącznik](../connector/README.md), uruchamia go i otwiera dashboard z adresem i tokenem po znaku `#`. Przy pierwszym połączeniu i przy zamianie na inny łącznik strona pyta o zgodę. Łącznik działa potem w tle, bez okna, więc terminal można zamknąć. Kończy się po restarcie komputera albo po kliknięciu **Disconnect** w **Settings → Account and data**. Ponowne wklejenie komendy zastępuje działającą kopię najnowszą, a ta sama przeglądarka łączy się sama. Połączenie należy do konta, które je utworzyło. Gdy w tej przeglądarce zaloguje się inne konto, strona je usuwa i trzeba wkleić komendę ponownie. Chrome może raz zapytać o dostęp do aplikacji na urządzeniu. Safari blokuje takie połączenia ze stron HTTPS.

Plik `public/local.js` tworzy `scripts/build-dashboard.ts` z `apps/connector`. Kod strony jest w `features/Dashboard/web/local.ts`.

### Rozszerzenie i Asc Desktop

Potrzebne są:

1. Chrome, Edge lub Chromium z rozszerzeniem Asc i jego ID w `NEXT_PUBLIC_ASC_EXTENSION_ID`.
2. Zainstalowane Asc Desktop, uruchomione co najmniej raz.
3. Włączone w ustawieniach rozszerzenia **Send questions to Asc Desktop** i **Use Asc Desktop in the dashboard**.

Rozszerzenie nie jest jeszcze wydane, więc strona nie wspomina o nim osobom, które go nie mają. Po publikacji w Chrome Web Store wpisz adres wtyczki do `ASC_EXTENSION_STORE_URL`. W Chrome i Edge bez wtyczki nad czatem pojawi się wtedy informacja z przyciskiem do sklepu, a druga w **Settings → Account and data**. Zamknięta wraca po odświeżeniu strony. Po dodaniu wtyczki trzeba odświeżyć stronę.

### Dane i ustawienia

Wątki i zrzuty pozostają na komputerze i nie trafiają na serwer Asc. Dashboard nie pokazuje, w jakich folderach pracują wątki, i nie usunie wątku, którego [worktree](../desktop/README.md#foldery-i-git) istnieje. Dyktowanie, skrót globalny, autostart, ikona aplikacji, aktualizacje i instalacja CLI są dostępne tylko w Asc Desktop. Skopiowana odpowiedź zawiera znaczniki zamiast prywatnych wartości. Odpowiedzi można [czytać na głos](../desktop/README.md#czytanie-na-głos), gdy przeglądarka ma głos działający na komputerze. Głosy online, na przykład głosy Google w Chrome, są pomijane, bo wysyłają tekst na serwer. Konto i sesje są pod `/dashboard/settings`.

**Settings → Appearance → Picture** zmienia sam obrazek, bez kolorów motywu. Wybór zostaje w tej przeglądarce i nie zmienia ikony Asc Desktop. Wybranie motywu przywraca jego obrazek.

Bez połączenia działają konto, sesje i ustawienia, a zamiast czatu widać komendę łącznika. Lista modeli pochodzi z CLI, więc modele domyślne wybierzesz dopiero po połączeniu.

**Delete account** w **Settings → Account and data** usuwa konto, sesje, urządzenia i ustawienia. Wymaga wpisania adresu email i logowania sprzed najwyżej 10 minut. Zastępuje ono hasło, bo konta Asc loguje tylko Google i GitHub. Wątki i zrzuty na komputerze zostają. Kod jest w `utils/account-deletion.ts` i `packages/auth/src/accounts.ts`.

Modele domyślne, motyw, ulubione modele, propozycje pytań, zachowanie po nowym zrzucie i miejsca okienek są zapisywane na koncie w tabeli `accountSettings`. Bez Asc Desktop strona czyta je i zapisuje bezpośrednio przez `/api/account/settings`. Gdy aplikacja jest połączona, ale niezalogowana, strona wymienia ustawienia między nią a kontem. Zalogowana aplikacja robi to sama. Kod jest w `features/Dashboard/web/settings.ts`. Listę ekranów zna tylko Asc Desktop. Bez niego edytor miejsc pokazuje ekran, na którym jest przeglądarka.

Dashboard i Asc Desktop to osobne aplikacje. Mogą używać tego samego konta Asc, ale każda loguje się i wylogowuje sama. Logowanie rozpoczęte w Asc Desktop przechodzi przez `/login` i `/connect`, po czym wraca do aplikacji. Nie otwiera dashboardu ani strony konta wtyczki. Rozpoznaje je `isDesktopSignIn` w `utils/extension-client.ts`. Przeglądarka pozostaje po nim zalogowana na stronie Asc.

### Nagłówki i strony prawne

`next.config.ts` ustawia nagłówki bezpieczeństwa na każdej stronie. Dashboard ma ostrzejszą CSP bez skryptów inline. Pozostałe strony muszą je dopuszczać, bo wstawia je Next.js. Pełna CSP działa tylko w buildzie produkcyjnym.

Treść `/privacy` i `/terms` jest w `legal/`, po angielsku i po polsku. Pozostałe języki dostają angielską. Operatora wskazuje link do profilu LinkedIn (`OPERATOR` w `legal/index.ts`), a `ASC_CONTACT_EMAIL` dodaje adres do kontaktu. Po zmianie w przetwarzaniu danych popraw obie wersje i datę.

Pełna instrukcja: [README monorepo](../../README.md). Zachowano dotychczasowe notatki `bugs.md` i `todo.md`.
