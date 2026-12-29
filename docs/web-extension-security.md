# Bezpieczna komunikacja website–extension

Zmiana zastępuje parowanie przez `window.postMessage` i ręczne wklejanie JWT. Wymaga wspólnego wdrożenia website, proxy, rozszerzenia i migracji `20261025200000_secure_extension_pairing`. Stary klient przestaje działać celowo: jego tokeny nie potwierdzały bezpiecznie tożsamości.

## Granice zaufania

- Odwiedzana strona jest niezaufana. Nie ma już listenera `window.message` ani dostępu do parowania, ustawień, identyfikatora urządzenia czy poświadczeń.
- Website używa `chrome.runtime.sendMessage(extensionId, ...)`. Manifest dopuszcza tylko skonfigurowany host Asc; worker dodatkowo sprawdza dokładny origin z portem, top-level frame, URL karty i nadawcę. Dostępne operacje to `asc.hello`, `asc.connection.open`, `asc.website.signed-in` i `asc.connection.complete`. Powiadomienie signed-in nie przyjmuje poświadczeń i nie paruje użytkownika. Complete dostarcza wyłącznie jednorazowy kod z potwierdzonej karty do istniejącej, prywatnej próby z PKCE; nie pozwala stronie zainicjować próby ani wybrać konta bez potwierdzonego grantu serwera.
- `HELLO` potwierdza instalację i wersję. Nie potwierdza powiązania konta. Website nie wyświetla fikcyjnego „Connected”.
- Parowanie, status konta i disconnect są dostępne tylko z prywatnej strony `chrome-extension://<id>/connect.html` (lub własnej strony index), otwartej w karcie. Worker sprawdza ID rozszerzenia, ścieżkę i ramkę; sama nazwa komunikatu nie daje uprawnienia.
- Skrypt w stronie (`src/inject.ts`) nie może zlecić workerowi żadnej operacji. Tylko wstawia ramkę i podaje jej adres strony, zaznaczenie i położenie okienka.
- Ramka `overlay.html` może zlecić konkretne operacje capture/describe/maintenance, odczyt samego boolean stanu logowania (`asc.auth.status`), trzech ustawień wyglądu okienka: motywu, zachowania po nowym zrzucie i miejsc (`asc.settings`) i otwarcie konta. Stan nie zawiera email, ID, tokenów ani credentials. Nie oferuje dowolnego fetch, dowolnych nagłówków ani wyboru hosta API.
- Sesja Better Auth ustala użytkownika po stronie serwera. `userId` przesłany przez klienta jest odrzucany. Server action dodatkowo sprawdza Origin i allowlistę callbacków.

- Dashboard otwiera port `asc.dashboard`. Worker przyjmuje go tylko z dokładnego originu Asc, ze ścieżki `/dashboard`, z top-level frame karty i przy włączonym przełączniku **Use Asc Desktop in the dashboard**. Przełącznik jest domyślnie wyłączony i zmienia się go tylko na prywatnej stronie rozszerzenia. Jego wyłączenie zamyka otwarte porty.
- Polecenia dashboardu to zamknięta lista `DASHBOARD_COMMANDS`, sprawdzana w workerze i ponownie w `dashboard.rs`. Nie ma na niej instalowania CLI, odczytu prywatnych wartości, skrótów, autostartu ani aktualizacji. XSS na `/dashboard` przy włączonym przełączniku dałby jednak dostęp do lokalnych wątków i możliwość pytania dostawców. Dlatego ta ścieżka ma osobną, ścisłą CSP bez skryptów inline i zewnętrznych połączeń.

Konteksty rozszerzenia są zaufane względem strony. Całe okienko działa w ramce z originu rozszerzenia, więc strona nie widzi pytań, odpowiedzi, zrzutów ani naciskanych klawiszy:

- Ramka powstaje dopiero po pierwszym użyciu Asc na stronie. Jej adres jest jednorazowy (`use_dynamic_url`), a ramki ze stałym adresem Chrome blokuje.
- Ramka i skrypt w stronie potwierdzają się losowym sekretem, a dalej rozmawiają przez port rozszerzenia, nie przez `window.message`.
- Strona może przykryć, przezroczyścić lub przeskalować ramkę, żeby wyłudzić kliknięcie. `src/lib/in-sight.ts` sprawdza to przez IntersectionObserver v2. Gdy okienka nie widać w całości, pytanie nie wychodzi, a użytkownik dostaje komunikat.
- Strona nadal może usunąć ramkę lub ją zasłonić, czyli przeszkodzić w pracy. Wie też, że Asc jest otwarty.
- Strona z nagłówkiem CSP `sandbox` nie pozwala wstawić ramki. Asc się na niej nie otworzy.

XSS na domenie Asc nadal jest zagrożeniem; nonce i requestId nie zastępują ochrony tej domeny.

## Parowanie i sesje

Serwer dopuszcza dokładnie `https://<id>.chromiumapp.org/callback` oraz wariant Ungoogled Chromium używany w zgłoszeniu z Helium: `https://<id>.ch40m1umapp.qjz9zk/callback`. Zamiana domen wynika z [reguł Ungoogled Chromium](https://github.com/ungoogled-software/ungoogled-chromium/blob/master/domain_regex.list). Obie formy wymagają ID z serwerowej allowlisty. Rozszerzenie sprawdza wynik `getRedirectURL` i własne ID, a przed rozpoczęciem żądania wybiera standardowy `chromiumapp.org`, przechwytywany przez [natywny kod Chromium](https://github.com/chromium/chromium/blob/main/chrome/browser/extensions/api/identity/identity_launch_web_auth_flow_function.cc). Samo zaakceptowanie zamiennika domeny na stronie nie gwarantuje powrotu przez `launchWebAuthFlow`. Grant pozostaje związany z dokładnym URI z żądania; worker nigdy nie zamienia domeny otrzymanej odpowiedzi. Inne hosty, porty i ścieżki są odrzucane. Zgodność całego OAuth w Helium wymaga jeszcze testu w tej przeglądarce.

Powiadomienie `asc.account.changed` po parowaniu jest wysyłane dopiero po zapisaniu credentials i zwolnieniu blokady parowania. Odbiorca może natychmiast zweryfikować sesję. Formularz ponawia weryfikację także po otwarciu zaznaczenia oraz powrocie do karty; starsza odpowiedź nie zastępuje wyniku nowszego sprawdzenia.

Ekran konta pokazuje rewizję przepływu i allowlistowany kod błędu. `AUTH_WINDOW_*` oznacza brak poprawnego wyniku z API przeglądarki, `AUTH_TIMEOUT` przekroczenie czasu, `CALLBACK_REJECTED` odrzucenie otrzymanego URI/state/parametrów, `PAIRING_NETWORK_ERROR` błąd kontaktu z API po callbacku, `PAIRING_EXCHANGE_FAILED` nieudaną odpowiedź HTTP przy wymianie, a `PAIRING_STORAGE_FAILED` nieudany zapis credentials. Surowe `chrome.runtime.lastError`, URL callbacku, state, kod i credentials nie są wyświetlane ani zapisywane w diagnostyce. Obecne potwierdzenie kodów parowania w bazie bez ich wymiany nie wystarcza do przypisania konkretnego błędu przeglądarki; wymagana jest ponowna próba z kodem diagnostycznym.

Transport HTTP jest wywoływany jako samodzielna funkcja; konfiguracja workera dodatkowo owija natywny `fetch`. Wywołanie niezwiązanego `fetch` jako metody obiektu zależności może powodować przeglądarkowy `Illegal invocation` przed kontaktem z API, mimo że mocki i Bun akceptują takie wywołanie. Test regresji odtwarza niewłaściwego odbiorcę i sprawdza prawidłowe parowanie przez poprawiony transport. `PAIRING_NETWORK_ERROR` obejmuje również taki wyjątek przed wysłaniem żądania, a nie tylko rzeczywistą niedostępność sieci.

1. Użytkownik otwiera ikonę Asc albo przycisk „Open extension account”. Rozszerzenie otwiera prywatną stronę konta.
2. Kliknięcie logowania otwiera zwykłą kartę Asc (`transport=tab`), bez `launchWebAuthFlow`. Worker generuje niezależne `state` i verifier (32 bajty). Verifier, dokładny URI, ID karty i czas utworzenia są przechowywane wyłącznie w `storage.session` z `TRUSTED_CONTEXTS`; do website trafia challenge SHA-256. RPC rozpoczęcia zwraca od razu `{opened:true}`, więc logowanie nie utrzymuje długiego żądania ani timera w workerze. Starszy natywny wariant pozostaje w kodzie dla zgodności, lecz ekran konta go nie używa.
3. Website zachowuje parametry po logowaniu, pokazuje konto i wymaga jawnego potwierdzenia. Logowanie nie udziela automatycznej zgody na parowanie.
4. Server action po weryfikacji sesji zapisuje hash losowego kodu wraz z użytkownikiem, challenge, dokładnym redirect URI i terminem 2 minut. Callback musi odpowiadać ID z serwerowej allowlisty i ścieżce `/callback`.
5. Website przekazuje wynik server action przez `asc.connection.complete` do dokładnego ID rozszerzenia. Nie nawiguje do wirtualnej domeny callbacku. Worker weryfikuje origin, `/connect`, top-level frame, ID zapisanej karty, maksymalnie 5-minutowy wiek próby, dokładny callback, jeden kod i poprawny state. Obca karta, obce adresy, dodatkowe parametry i fragmenty są odrzucane. Poprawna próba jest usuwana przed wymianą kodu; równoległe callbacki nie powodują drugiej wymiany. Website otrzymuje jedynie `{connected:true}` po zapisie credentials, nigdy tokeny ani email.
6. Wymiana kodu z verifierem atomowo zużywa grant i tworzy/odnawia sesję urządzenia w jednym zapytaniu SQL. Błędna próba nie zużywa poprawnego kodu. `deviceId` jest identyfikatorem, nie uprawnieniem.
7. Access JWT żyje 10 minut; serwer weryfikuje HS256, issuer, audience, termin, konto, sesję, generation i aktywny rekord w bazie. Ponowne parowanie zmienia generation, unieważniając stary access.
8. Refresh jest losowy, ma 30-dniowy termin sesji i jest przechowywany na serwerze wyłącznie jako hash. Każdy refresh rotuje token; użycie wcześniej zużytego tokenu odwołuje rodzinę sesji w tej samej generation. Token sprzed ponownego parowania nie może odwołać nowego połączenia. Worker współdzieli jedno odświeżenie między równoległymi zapytaniami.
9. Disconnect najpierw odwołuje sesję na serwerze, następnie usuwa dane lokalne. Niedostępny serwer daje błąd i umożliwia retry. Revoke blokuje także jeszcze niewygasły JWT.

Access trafia do `chrome.storage.session`, refresh do `chrome.storage.local`. Oba magazyny są ograniczane przez `setAccessLevel(TRUSTED_CONTEXTS)` przed obsługą RPC. Błąd tej inicjalizacji blokuje operacje. Poświadczenia nie trafiają do website, content scriptu ani odpowiedzi RPC. Błąd zapisu wywołuje próbę revoke nowo wystawionej sesji i usuwa częściowy zapis.

Zmiana konta/disconnect czyści stan otwartych overlayów. Zwykłe odświeżenie access tokenu tego nie robi. Odpowiedź starego żądania nie może wyczyścić nowego konta. Nie ma automatycznego powtórzenia zapytania modelowego po 401; idempotencja rozliczeń pozostaje osobnym zadaniem.

Utrata odpowiedzi po poprawnej rotacji refresh może wymagać ponownego połączenia: ponowienie starego tokenu jest traktowane jako replay. Logowanie w zwykłej karcie może być kontynuowane po uśpieniu lub restarcie workera dzięki `storage.session`. Zamknięcie przeglądarki, przeładowanie rozszerzenia, zamknięcie karty logowania, disconnect lub rozpoczęcie nowej próby unieważnia poprzednią próbę. Po niejednoznacznym wyniku wymiany trzeba rozpocząć logowanie ponownie; kod nie jest automatycznie odtwarzany. Uśpienie w trakcie samej wymiany nadal może wymagać nowej próby.

## Protokół i limity

`packages/contracts` zawiera walidatory runtime i klienta RPC. Każdy komunikat ma `protocolVersion: 1`, UUID `requestId`, dozwolony typ i zweryfikowany payload. Odpowiedź musi odpowiadać wersji, ID oraz typowi żądania. Nieznane pola, w tym potencjalne sekrety, są odrzucane również przed wysłaniem odpowiedzi przez worker.

Klient ma deadline, obsługę anulowania oraz jeden punkt zakończenia i sprzątania listenerów/timerów. Późna lub podwójna odpowiedź jest ignorowana. Anulowanie oczekiwania RPC nie oznacza anulowania inference po stronie dostawcy. Autoryzacja ma osobny limit 300 sekund (dla logowania Google/MFA), HTTP 25 sekund, a UI parowania czeka do 330 sekund. Kod wydany po zgodzie nadal żyje tylko 2 minuty.

Pytanie ma maksymalnie 8000 znaków, do czterech obrazów inline PNG/JPEG/WebP, maksymalnie 7 mln znaków na obraz i 14 mln łącznie. Obowiązuje limit body proxy, zamknięty kontrakt i brak zdalnych image URL oraz starego `dataUrl`. Walidacja base64 nie zastępuje dekodowania i kontroli wymiarów obrazu; to kolejna warstwa do wdrożenia przed publicznym wydaniem.

Capture wiąże żądanie z aktywną kartą i oknem nadawcy. Sprawdza kartę przed i po oraz odrzuca wynik po przełączeniu karty, nawigacji lub reloadzie w trakcie capture. Syntetyczne kliknięcia i skróty strony nie inicjują capture, parowania ani wysłania pytania.

## Konfiguracja i wdrożenie

Weryfikacja wariantu kartowego (2026-10-29): `bun test` — 100 testów / 0 błędów; `bun run check` — typecheck i lint wszystkich aplikacji; buildy extension/proxy oraz website przeszły. Build website używał syntetycznej konfiguracji HTTPS i niedostępnej testowej bazy, bez dostępu do danych produkcyjnych. Odczytowe sprawdzenie lokalne potwierdziło HTTP 200 dla `/connect?...&transport=tab` i HTTP 204 z poprawnym CORS dla preflightu rozszerzenia. To nie zastępuje pełnej próby Google OAuth w Helium użytkownika.

| Aplikacja | Ustawienia |
| --- | --- |
| extension | `VITE_ASC_WEB_ORIGIN`, `VITE_PROXY_BASE_URL` — same originy, bez ścieżek i credentials |
| website | `NEXT_PUBLIC_BASE_URL`, zgodny `BETTER_AUTH_URL`, `NEXT_PUBLIC_ASC_EXTENSION_ID` do wykrywania, `ASC_EXTENSION_IDS` jako serwerowa lista ID do parowania, `EXTENSION_ACCESS_SECRET`, bo website obsługuje też `/user` i `/settings` z proxy |
| proxy | `ASC_WEB_ORIGIN`, `ASC_EXTENSION_IDS` do CORS, `EXTENSION_ACCESS_SECRET` zawierający co najmniej 32 losowe bajty |
| oba serwery | ta sama baza w `DATABASE_URL` lub, z pierwszeństwem, w `ASC_DATABASE_DATABASE_URL` (tę dodaje Neon w Vercelu), zweryfikowane TLS, opcjonalnie `DATABASE_CA_CERT` |

ID rozszerzenia jest publiczne. Dla unpacked odczytaj je w `chrome://extensions`, dla Store użyj docelowego ID i przebuduj website. Redirect URI generuje samo `chrome.identity.getRedirectURL('callback')`; nie konfiguruj alternatywnych callbacków.

`bun run --filter @asc/extension build:release` wymaga jawnych HTTPS originów. Zwykły build/dev pozwala na HTTP wyłącznie dla localhost/127.0.0.1. Manifest jest generowany na podstawie originu website, a worker nadal sprawdza dokładny port. Przed wysyłką do Store używaj świeżego katalogu wynikowego i release builda; nie pakuj lokalnego dist ani plików `.env`.

W produkcji `NODE_ENV=production`, jawne domeny i wszystkie wymagane sekrety muszą być ustawione w środowisku obu serwerów. URL bazy nie może wyłączyć weryfikacji certyfikatu przez `sslmode=no-verify`. Lokalna baza bez TLS wymaga loopbacku, środowiska innego niż production i `DATABASE_SSL_MODE=disable`.

Na stagingu z backupem i ustalonym baseline zastosuj migracje zgodnie z [instrukcją bazy](database-migrations.md). Nowa migracja jest transakcyjna, dodaje granty i historię zużytych refresh tokenów oraz ustawia `connected=false` dla dawnych sesji. Zachowuje konta i rekordy urządzeń. Użytkownik musi połączyć rozszerzenie ponownie. Dopiero potem uruchom nowy backend i website oraz przeładuj rozszerzenie i karty.

## Weryfikacja i dalsze bramki

Weryfikacja 2026-10-25: **54 testy przeszły**, TypeScript (w tym testy rozszerzenia), ESLint, walidacja Prisma oraz build proxy, extension i website zakończyły się poprawnie. Build website nadal zgłasza błąd Better Auth dotyczący połączenia/walidacji schematu bazy; nie potwierdza działania logowania. Release build z lokalnymi originami został zgodnie z założeniem odrzucony przed bundlowaniem.

`bun test` obejmuje walidację i korelację RPC, zaufanych nadawców, obce domeny/iframe, zakaz operacji uprzywilejowanych dla content scriptu, timeout/abort, PKCE, błędne callbacki, brak zapisu przy błędzie, rotację i single-flight, race zmiany konta, capture oraz serwerową autoryzację.

Testy PGlite wykonują rzeczywisty SQL i wszystkie migracje na izolowanej bazie: jednorazowość i konkurencyjne użycie kodu, hash kodu/refresh, wygaśnięcie, JWT claims, izolację kont, ponowne parowanie, refresh replay i revoke. PGlite nie zastępuje testu konkurencji i blokad na docelowym PostgreSQL z wieloma połączeniami.

Sprawdzony został też przepływ integracyjny czystych modułów website, routera RPC, kontrolera konta, HTTP Hono i SQL: zgoda, parowanie, zapytanie modelu przez atrapę i odwołanie dostępu. Odczyt HTTP działającego proxy potwierdził 401 dla anonimowego inference i 410 dla starego setupu. Website wysyła nagłówki DENY/frame-ancestors/no-referrer/no-store oraz odrzuca niepoprawny link parowania. Nie jest to pełny E2E Chrome/OAuth. Podgląd T3 miał timeouty snapshotu i pozostawał ukryty; renderu interaktywnego nie uznano za zweryfikowany.

Przed wydaniem nadal wymagane są:

- E2E w prawdziwym Chrome z załadowanym rozszerzeniem: OAuth, consent, callback identity, restart workera, offline, zmiana konta, revoke, capture i spoofing ze złośliwej strony.
- Próba migracji, backup/restore i TLS na rzeczywistym PostgreSQL. Wcześniej zgłaszany `XX000` nie został rozwiązany tą zmianą.
- Limity kosztów na proxy (limity częstotliwości są w `apps/proxy/lib/rate-limit.ts`), idempotencja inference, licznik usage i obsługa niejednoznacznego wyniku. Sam poprawny token nadal nie jest limitem wydatków.
- Pełny lifecycle konta. Wygasłe granty, tokeny i sesje usuwa `forgetExpired` w `packages/auth` przy każdym nowym połączeniu. Lista/revoke sesji i urządzeń jest dostępna w ustawieniach website po migracji `20261026120000_account_sessions`.
- Dekodowanie i limity wymiarów obrazów, poprawa crop przy zmianie zoom/viewport, retencja danych i ujawnienia Store. Uprawnienie `<all_urls>` nadal wynika z obecnego auto-overlay/capture i wymaga osobnej decyzji produktowej.

Dokumentacja API: [externally_connectable](https://developer.chrome.com/docs/extensions/reference/manifest/externally-connectable), [MessageSender](https://developer.chrome.com/docs/extensions/reference/api/runtime#type-MessageSender), [identity](https://developer.chrome.com/docs/extensions/reference/api/identity#method-launchWebAuthFlow). Te API zapewniają kanały przeglądarki; walidacja, zgoda i PKCE są odpowiedzialnością Asc.

## Łącznik bez rozszerzenia

`apps/connector` łączy dashboard z Codexem i Claude Code przez WebSocket na `127.0.0.1`. Każda strona może próbować otworzyć taki adres, dlatego łącznik sprawdza dwie rzeczy:

- Nagłówek `Origin` musi być dokładnie adresem strony z komendy. Strona nie może go podrobić.
- Obie strony muszą znać 32-bajtowy losowy token. Chroni on przed innymi użytkownikami tego komputera. Token jest w pliku z prawami `0600` i w linku po znaku `#`, więc nie trafia na serwer. Dashboard usuwa go z paska adresu i trzyma w `localStorage` swojej domeny.

Token nie przechodzi przez połączenie. Każda strona wysyła losową wartość, a druga odpowiada podpisem HMAC-SHA256 z tokenem jako kluczem. Podpis obejmuje obie wartości, port i nazwę strony, więc nie da się go użyć ponownie ani przekazać na inny port. Łącznik potwierdza się pierwszy. Program, który zajmie jego port, na przykład po restarcie komputera, nie dostanie ani tokenu, ani pytań.

Link z nowym tokenem może przysłać każdy, a program z jego adresu dostawałby pytania użytkownika. Dlatego dashboard zapisuje taki adres dopiero po zgodzie, także przy pierwszym połączeniu. Bez pytania przyjmuje tylko link z tokenem, który już ma, na przykład po zmianie portu. Pytanie jest jedno naraz, a przycisk zgody działa po sekundzie, żeby nie trafiło w niego przypadkowe kliknięcie.

Połączenie bez nagłówka `Origin` może otworzyć tylko program na komputerze, bo przeglądarka zawsze go wysyła. Także wtedy potrzebny jest podpis, a jedyne, co łącznik wykona, to zatrzymanie. Tak nowa kopia zastępuje starą.

Łącznik działa w tle bez okna, do restartu komputera albo kliknięcia **Disconnect**. Nie dopisuje się do autostartu.

Łącznik przyjmuje tylko polecenia z `DASHBOARD_COMMANDS` i tylko te, które obsługuje. Modele działają bez narzędzi, a Codex dodatkowo w piaskownicy tylko do odczytu. Serwery MCP użytkownika są wyłączone. Gdy Codex nie poda ich listy, rozmowa się nie zaczyna. CSP dashboardu pozwala łączyć się wyłącznie z własną domeną i `ws://127.0.0.1`.

Połączenie, które przed podpisem wyśle ponad 16 KB, jest zrywane.

Komenda wykonuje kod pobrany ze strony Asc, tak jak instalator, ale tylko wtedy, gdy zgadza się SHA-256 zapisane w komendzie. Chroni to komendę skopiowaną wcześniej oraz przed podmianą samego pliku. Kto przejmie całą stronę, może podmienić także pokazywaną komendę.
