# Asc — analiza kodu i plan publicznego wydania

Data: **2026-10-25**. Audytowany stan: `main`, commit `e0c048d5c951749613204b28296591c116717e4c`.

Dokument łączy trzy osobne audyty agentów: backendu, website i rozszerzenia. Stan kodu oceniono statycznie, na podstawie implementacji i istniejących testów. W poprzednim kroku na tym commicie przeszło 17 testów, TypeScript, ESLint, walidacja Prisma i build wszystkich aplikacji. Testy korzystają z atrap modeli/Chrome oraz PGlite; nie potwierdzają działania OAuth, billing ani autoryzacji na produkcji. Skonfigurowana baza odrzucała nawet `SELECT 1` kodem `XX000`; przyczyna pozostaje do ustalenia.

To plan realizacji oparty na wskazanym commicie. Rozpoczęto wdrażanie zabezpieczeń komunikacji, parowania i sesji urządzeń; aktualny zakres, konfigurację i pozostałe bramki opisuje [bezpieczeństwo web–extension](web-extension-security.md). Nie oznacza to ukończenia całych etapów planu ani gotowości do publicznego wydania.

## 1. Uzgodniony produkt i decyzje do realizacji

### Uzgodnione z właścicielem

- Pierwsze wydanie zachowuje obecny przepływ: użytkownik uruchamia rozszerzenie, zaznacza fragment strony, dodaje pytanie/obrazy i otrzymuje odpowiedź modelu.
- Web pełni rolę dodatku: logowanie, instalacja i połączenie rozszerzenia, konto, historia rozmów, usage oraz plan płatny.
- Docelowo obsługujemy zarówno własne klucze API, jak i dostęp abonamentowy dostawców, **jeśli istnieje oficjalna integracja odpowiednia dla Asc**.
- Ceny, budżety modeli i zasady abonamentu Asc są do ustalenia.
- Działania w przeglądarce mają trafić do późniejszego etapu, po sprawdzeniu możliwości publikacji takiej funkcji w Chrome Web Store.

### Rekomendowane decyzje techniczne

| Obszar | Rekomendacja | Status |
| --- | --- | --- |
| Backend | Hono na Cloudflare Workers, po małym POC zgodności i kosztów | Do potwierdzenia pomiarem |
| Baza | Zachować PostgreSQL i Prisma; połączenie z Workers przez Hyperdrive bez cache dla danych prywatnych | Rekomendacja |
| Redis | Usunąć obecną nieużywaną zależność operacyjną | Rekomendacja |
| Tożsamość | Jedna implementacja auth i uprawnień po stronie API; web i extension są klientami | Rekomendacja |
| Parowanie | Jednorazowy kod + PKCE, uruchamiane z zaufanego UI rozszerzenia | Rekomendacja |
| Web–extension | Wąskie `externally_connectable` na domenie Asc, osobno od logowania i transportu AI | Rekomendacja |
| Sekrety | Klucze dostawców w szyfrowanym magazynie backendu; tokeny Asc wyłącznie w zaufanych kontekstach rozszerzenia | Rekomendacja MVP |
| Modele | Wspólny adapter modeli, katalog możliwości i kosztów; OpenAI/Anthropic/OpenRouter przez oficjalne API | Rekomendacja |
| OpenCode | Osobny eksperyment integracyjny, bez uzależniania MVP od procesu OpenCode | Rekomendacja |
| Usage | Budżet kosztowy w krótkim oknie + twardy budżet miesięczny, rezerwacja przed generowaniem | Rekomendacja; wartości TBD |
| Historia | Backend jako źródło prawdy; web początkowo tylko odczytuje rozmowy | Rekomendacja |
| Przeglądarki | Najpierw Chrome/Chromium desktop, kolejne platformy po stabilizacji | Założenie zakresu |

## 2. Stan każdej aplikacji

### 2.1 Backend — `apps/proxy`

**Co istnieje:** Bun + Hono, Prisma/PostgreSQL, rzeczywiste wywołanie OpenRouter, JSON dla pytań obrazowych, zapis sesji urządzenia, setup JWT i hasz refresh tokenu, cache maintenance, migracje z ochroną dawnych danych. Fabryki routerów i wstrzykiwane zależności nadają się do zachowania.

**Czego jeszcze nie ma:** egzekwowanej tożsamości w endpointach, refresh/revoke, historii, BYOK, ledgeru kosztów, abonamentów, rzeczywistego katalogu modeli, streamingu, anulowania i idempotencji. Podłączony Redis nie obsługuje żadnej funkcji endpointów.

| Priorytet | Ustalenie i konsekwencja | Dowód w kodzie |
| --- | --- | --- |
| P0 | Anonim może wywołać model na kluczu Asc. Endpoint nie weryfikuje tokenu, planu ani budżetu. | [openRouter.ts](../apps/proxy/routes/openRouter.ts#L38) |
| P0 | Publiczny generator setup tokenu podpisuje `userId` dostarczony w JSON. Kontrola sesji w server action nie chroni bezpośredniego wywołania API. | [user.ts](../apps/proxy/routes/user.ts#L60) |
| P0 | Setup JWT ma `jti`, ale nie jest jednorazowo zużywany. Access tokeny nie są sprawdzane; brakuje rotacji refresh i unieważniania urządzeń. | [user.ts](../apps/proxy/routes/user.ts#L67), [schema.prisma](../apps/proxy/prisma/schema.prisma#L76) |
| P0 | Odczyt/zmiana statusu urządzenia ufa `userId/deviceId` klienta. CORS odbija dowolny origin z credentials. CORS nie zapewnia autoryzacji. | [user.ts](../apps/proxy/routes/user.ts#L15), [proxy.ts](../apps/proxy/proxy.ts#L12) |
| P0 | Brak limitów kosztu, liczby/bajtów/pikseli obrazów, outputu, długości promptu i równoległości. Brak aplikacyjnego deadline i ochrony retry. | [openRouter.ts](../apps/proxy/routes/openRouter.ts#L21) |
| P0 | Połączenie z bazą ma wyłączoną weryfikację certyfikatu; konfiguracja sekretów nie jest walidowana przy starcie. | [prisma.ts](../apps/proxy/lib/prisma.ts#L5), [constants.ts](../apps/proxy/constants.ts#L1) |
| P1 | `/health` potwierdza tylko proces HTTP. Maintenance nie blokuje inference po stronie serwera. | [proxy.ts](../apps/proxy/proxy.ts#L40), [settings.ts](../apps/proxy/routes/settings.ts#L6) |
| P1 | Jedno pytanie trafia do stałego modelu; URL jest tylko dopisywany do promptu. Backend nie pobiera treści strony ani historii rozmowy. | [openRouter.ts](../apps/proxy/routes/openRouter.ts#L7), [utils.ts](../apps/proxy/utils.ts#L23) |

Migracja uzupełniająca jest wartościowym początkiem, ale test na PGlite nie zastępuje migracji kopii istniejącej bazy. Archiwum `User` zawiera dawne hasła i wymaga określenia retencji oraz ograniczenia dostępu. Pola `tokens`, `premiumTokens`, `pro`, `premium` nie są systemem rozliczeń.

### 2.2 Web — `apps/website`

**Co istnieje:** struktura Next.js, landing, prawdziwa integracja Better Auth z Google/GitHub i PostgreSQL, wylogowanie, akcja ustalająca użytkownika z sesji, UI parowania. Komponenty prezentacyjne można zachować.

**Co jest makietą:** statystyki zapytań/kredytów i plan Pro są stałymi JSX; historia i część modeli to placeholdery; status połączenia nie jest wiarygodnym odczytem backendowym. Zależności Polar są zainstalowane, ale nie stanowią implementacji checkout/webhook/entitlements. Nie ma BYOK ani OpenCode.

| Priorytet | Ustalenie i konsekwencja | Dowód w kodzie |
| --- | --- | --- |
| P0 | Matcher chroni tylko `/dashboard`; nie zapewnia ochrony jego podstron ani `/connect`. Layout dashboardu jest klientowy. Przed podłączeniem danych potrzebna jest kontrola serwerowa. | [proxy.ts](../apps/website/proxy.ts#L17), [dashboard/layout.tsx](../apps/website/app/(main)/dashboard/layout.tsx#L1) |
| P0 | `EXTENSION_PAIRED` ustawia sukces bez schematu, korelacji i potwierdzenia stanu sesji w API. | [ConnectProvider.tsx](../apps/website/features/Connect/providers/ConnectProvider.tsx#L61), [post-message.ts](../apps/website/utils/post-message.ts#L60) |
| P0 | Setup token jest logowany; połączenie PostgreSQL nie weryfikuje certyfikatu. | [ConnectLoading.tsx](../apps/website/features/Connect/components/ConnectLoading.tsx#L8), [auth-server.ts](../apps/website/utils/auth-server.ts#L7) |
| P1 | Onboarding i CTA instalacji są nieukończone. Detekcja dotyku może błędnie zablokować laptop z ekranem dotykowym. | [main/layout.tsx](../apps/website/app/(main)/layout.tsx#L6), [CTA.tsx](../apps/website/components/LandingPage/CTA.tsx#L17), [useIsMobile.ts](../apps/website/hooks/useIsMobile.ts#L16) |
| P1 | Rozwiązane: dashboard z fikcyjnymi wartościami zastąpił interfejs Asc Desktop z lokalnymi wątkami. Historia na serwerze i płatności nadal wymagają API. | [README website](../apps/website/README.md#dashboard) |
| P1 | Brakuje cyklu życia konta, eksportu/usuwania historii, zarządzania urządzeniami i działających dokumentów prywatności. | [login/page.tsx](../apps/website/app/login/page.tsx#L91), [SettingsCheckConnect.tsx](../apps/website/features/Dashboard/Settings/components/SettingsCheckConnect.tsx#L4) |

Minimalny docelowy web: `/login`, `/onboarding`, instrukcja instalacji, dashboard usage, historia tylko do odczytu, ustawienia kluczy/urządzeń/planu i dokumenty produktu. Nie budujemy drugiego pełnego klienta czatu w pierwszej wersji. Dashboard pozostaje dostępny na telefonie i bez rozszerzenia.

### 2.3 Rozszerzenie — `apps/extension`

**Co istnieje:** MV3, React, screenshot widocznego viewportu, zaznaczanie i crop, załączanie obrazów, JSON przez service worker, odpowiedź modelu i zapis credentials. `fullPageScreenshot` nie jest pełnym screenshotem przewijanej strony. Ręczny setup ma już obsługę zapisu i błędów, ale znajduje się w niewłaściwej granicy bezpieczeństwa.

**Co jest makietą/brakiem:** wybór modeli to lokalna lista owoców/warzyw, niezwiązana z faktycznym modelem; brak trwałej historii, kontekstu rozmowy, refresh/revoke, BYOK i usage. Załączenie strony przesyła URL, nie jej DOM.

Tabela opisuje stan z chwili powstania planu. Punkty P0 są naprawione: [obecne granice zaufania](web-extension-security.md#granice-zaufania).

| Priorytet | Ustalenie i konsekwencja | Dowód w kodzie |
| --- | --- | --- |
| P0 | Content script na `<all_urls>` przyjmuje setup, ustawienia i ping od dowolnej strony. Sprawdzenie `event.source === window` nie ustala zaufania do domeny. | [manifest.json](../apps/extension/public/manifest.json#L19), [inject.ts](../apps/extension/src/inject.ts#L27) |
| P0 | Pole setup tokenu i treść rozmowy są w otwartym Shadow DOM strony. Shadow DOM nie jest magazynem sekretów. | [inject.ts](../apps/extension/src/inject.ts#L18), [Credentials.tsx](../apps/extension/src/components/Credentials/Credentials.tsx#L41) |
| P0 | Worker ignoruje nadawcę. Ogólny `API_REQUEST` waliduje tylko `type`; transport nie dodaje przechowywanego access tokenu. | [service-worker.ts](../apps/extension/src/background/service-worker.ts#L11), [messaging.ts](../apps/extension/src/lib/messaging.ts#L198) |
| P0 | Tokeny trafiają do `storage.local` bez ograniczenia dostępu do trusted contexts. Nie ma logout/refresh/revoke. | [setup-connection.ts](../apps/extension/src/background/setup-connection.ts#L41) |
| P0 | Capture nie jest związane z `tabId/windowId/documentId` nadawcy. Zmiana karty/okna może przechwycić niewłaściwy widok; wymaga testu przeglądarkowego. | [service-worker.ts](../apps/extension/src/background/service-worker.ts#L76) |
| P1 | Crop opiera się na bieżącym DPR, a nie skali zapisanego obrazu. Brak spójnego resetu po scroll/zoom/resize/zmianie konta; załączniki mogą pozostać po zamknięciu. | [AppProvider.tsx](../apps/extension/src/components/Providers/AppProvider.tsx#L125), [FormProvider.tsx](../apps/extension/src/components/Form/providers/FormProvider.tsx#L109) |
| P1 | Limity UI nie są granicą API; brak limitu łącznego i wymiarów obrazu. Logi zawierają obrazy/odpowiedzi, a pełny URL może zawierać dane poufne. | [AttachmentsProvider.tsx](../apps/extension/src/components/Providers/AttachmentsProvider.tsx#L25), [AppProvider.tsx](../apps/extension/src/components/Providers/AppProvider.tsx#L41) |

Zachowujemy gest wyboru obszaru i pytanie o screenshot. Rekomendacja bezpieczeństwa: nakładka strony odpowiada za zaznaczenie, a logowanie, klucze i docelowo prywatna rozmowa znajdują się w stronie rozszerzenia/side panelu. Zamiana otwartego Shadow DOM na zamknięty nie zastąpi tej izolacji.

## 3. Czy serverless na Cloudflare ma sens?

**Tak — jako kandydat na API Asc.** Obciążenie to głównie zewnętrzne API modeli i krótkie operacje DB, a nie ciągłe wykonywanie kodu. Oczekiwanie na sieć nie jest liczone jako czas CPU. Workers Paid ma limit pamięci 128 MB, domyślnie 30 s CPU z możliwością zwiększenia do 5 min. Czas odpowiedzi HTTP może być dłuższy, dopóki klient pozostaje połączony; po rozłączeniu `waitUntil` daje ograniczony czas, a nie trwały background job. [Limity Workers](https://developers.cloudflare.com/workers/platform/limits/).

### Koszty i warunki decyzji

Na dzień analizy Workers Paid zaczyna się od **5 USD/mies.**, obejmuje 10 mln żądań i 30 mln ms CPU; nadwyżki to odpowiednio 0,30 USD/mln żądań i 0,02 USD/mln ms CPU. Hipotetyczne 1 mln żądań po 20 ms CPU mieści się w tych pakietach, więc koszt samego Workers wyniósłby 5 USD. To nie jest koszt całej aplikacji: osobno modele, baza, storage, logi, płatności i hosting weba. [Cennik Workers](https://developers.cloudflare.com/workers/platform/pricing/).

Hyperdrive jest obecnie wliczony w Workers Paid; nie zapewnia samej bazy PostgreSQL. [Cennik Hyperdrive](https://developers.cloudflare.com/hyperdrive/platform/pricing/).

Oszczędność na serwerze nie naprawi nieograniczonego endpointu AI. Najpierw trzeba kontrolować koszt każdego żądania. Przy małej skali prosty serwer Bun blisko bazy może być operacyjnie łatwiejszy i mieć porównywalny całkowity koszt.

| Wariant | Kiedy wybrać | Co trzeba sprawdzić |
| --- | --- | --- |
| Workers + PostgreSQL/Hyperdrive | Lekkie HTTP, OAuth, kontrolowane inference, webhooki, globalny ruch | Zgodność bibliotek, p95 DB/inference, CPU kryptografii, pamięć obrazów i koszt logów |
| Zarządzany proces Bun/Node blisko PostgreSQL | Najszybsze uruchomienie bez migracji runtime albo nieudany POC Workers | Koszt instancji, skalowanie, utrzymanie procesu, timeouty streamingu |
| Workers jako gateway + osobny runner | Dopiero jeśli pojawią się długie agentowe zadania lub proces OpenCode | Izolacja per użytkownik, poświadczenia, trwały stan, koszt dwóch warstw |

### Zakres POC Workers

1. Wydzielić aplikację Hono od lokalnego entrypointu Bun i skonfigurować Wrangler, bindings, kompatybilność oraz sekrety per środowisko.
2. Uruchomić Prisma/`pg` przez Hyperdrive. Istnieje oficjalna ścieżka integracji; zmiana ORM nie jest warunkiem migracji. Klient połączenia musi mieć lifecycle zgodny z żądaniem Workers. [Prisma/Hyperdrive](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-drivers-and-libraries/prisma-orm/), [połączenia PostgreSQL](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/).
3. **Wyłączyć cache Hyperdrive dla auth, uprawnień, budżetów i odczytów po zapisie.** Domyślny cache nie jest unieważniany samym zapisem i może zwrócić stary stan sesji/budżetu. [Query caching](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/).
4. Sprawdzić Better Auth, callback OAuth, weryfikację JWT, transakcję rezerwacji i kontrolowany stream z atrapą dostawcy.
5. Przetestować maksymalny dopuszczony obraz i zużycie pamięci, przerwanie połączenia, restart klienta, timeout dostawcy i brak końcowego usage.
6. Zmierzyć CPU, p50/p95, DB round-trips i koszt dla realistycznego scenariusza. Zapisać wynik w ADR przed wyborem hostingu.

**Go/no-go:** brak nieobsługiwanych zależności runtime; poprawna autoryzacja i transakcje; działający test rozłączeń; zmierzony akceptowalny koszt/latencja. Jeśli POC nie przejdzie, MVP może działać na Bun/Node z tymi samymi kontraktami. Nie przenosimy równocześnie bazy do D1 ani całego Next.js tylko po to, żeby wszystko było na Cloudflare.

Redis usuwamy, jeśli nadal nie ma zastosowania. Durable Objects pozostają opcją po pomiarze potrzeby koordynacji; PostgreSQL jest jedynym źródłem prawdy dla budżetów. R2 dodajemy dla wybranych załączników. Kolejka/outbox ma konkretne zadania: rozliczenia i cleanup; nie zastępuje atomowej rezerwacji. Nie planujemy uruchamiania procesu OpenCode w zwykłym Workerze; obsługa `child_process` w dokumentacji Workers obejmuje stub, a nie dowolne procesy. [Kompatybilność Node](https://developers.cloudflare.com/workers/configuration/compatibility-flags/).

## 4. Docelowe granice systemu

```mermaid
flowchart LR
    Web[Web: konto, instalacja, historia, usage] --> API[API Asc: auth, ownership, modele, budżety]
    Page[Nakładka: zaznaczenie na stronie] --> Ext[Zaufane UI rozszerzenia + service worker]
    Web -. HELLO / otwarcie połączenia .-> Ext
    Ext --> API
    API --> DB[(PostgreSQL: sesje, rozmowy, ledger)]
    API --> Vault[Zaszyfrowane credentials]
    API --> Providers[Oficjalne API modeli]
    API --> Media[Opcjonalne tymczasowe załączniki R2]
```

- Backend ustala tożsamość, sprawdza ownership, uprawnienia, limity, billing i stan urządzenia. `userId` w payloadzie nie stanowi autoryzacji.
- Web nie łączy się bezpośrednio z dostawcami modeli ani nie ma własnego, niezależnego źródła salda. Jego zadaniem jest prezentacja danych z API.
- Rozszerzenie wykonuje capture i posiada sesję urządzenia. Odwiedzana strona jest niezaufanym źródłem treści, nie klientem uprzywilejowanego RPC.
- Wspólny pakiet kontraktów zawiera również schematy runtime, wersje protokołu, błędy i zdarzenia, nie tylko interfejsy TypeScript.

### Jeden autorytet auth

Rekomendacja docelowa: przenieść wspólną konfigurację Better Auth do warstwy API. Zachować istniejące konta i schemat; zaplanować migrację callbacków i ewentualne ponowne logowanie. Nie utrzymywać dwóch niezależnych issuerów sesji.

Dla weba preferowany jest jeden publiczny origin i routing `/api/*` do backendu. Upraszcza to cookies, CSRF i SSR. Web może nadal być hostowany oddzielnie; gateway/BFF musi prawidłowo przekazywać cookies i nagłówki oraz wyłączyć cache odpowiedzi prywatnych. To element POC wdrożenia, nie założenie, że SSR Next odczyta host-only cookie innej subdomeny. Jeśli wybierzemy osobne originy, potrzebny jest osobny ADR dotyczący BFF, CORS, cookies i CSRF.

Migracja hostingu i auth może być etapowa, ale każdy stan przejściowy musi mieć jeden jasno wskazany sposób weryfikowania sesji. Nie dodajemy zaufanego `X-User-Id` bez weryfikowanego, krótkotrwałego uwierzytelnienia serwer–serwer.

## 5. Komunikacja web–extension i bezpieczne połączenie konta

### 5.1 Wykrycie instalacji

Na produkcji `externally_connectable.matches` zawiera wyłącznie dokładną domenę HTTPS Asc. Osobny build developerski może dopuszczać localhost. Stabilny ID rozszerzenia i adres sklepu są konfiguracją środowiska. Używamy `runtime.onMessageExternal` i walidujemy origin/nadawcę oraz schemat. [Manifest Chrome](https://developer.chrome.com/docs/extensions/reference/manifest/externally-connectable).

Minimalne komunikaty z weba: `HELLO` i `OPEN_CONNECT`. `HELLO` zwraca tylko `installed`, `extensionVersion`, `protocolVersion` i dostępne funkcje. Nie zwraca tokenów, trwałego `deviceId`, kluczy ani treści kart. W tym kanale nie ma dowolnego endpointu, capture ani zmiany konta na podstawie przesłanego tokenu.

Stany onboardingu: `checking`, `detected`, `not_detected`, `unsupported_browser`, `outdated`, `connecting`, `connected`, `error`. Timeout oznacza „nie wykryto”, nie dowód braku instalacji. Pokazujemy retry i link do sklepu; nie stosujemy pętli automatycznych przekierowań. Instalacja rozszerzenia, parowanie konta i aktywność sesji to trzy różne stany. Dashboard z danymi konta działa również bez rozszerzenia.

### 5.2 Logowanie i parowanie

Rekomendowany przepływ korzysta z `chrome.identity.launchWebAuthFlow`. Chrome obsługuje przechwycenie redirectu; PKCE, `state`, jednorazowość kodu i uprawnienia implementuje Asc. [Identity API](https://developer.chrome.com/docs/extensions/reference/api/identity).

1. Użytkownik wybiera „Połącz” w prywatnej stronie rozszerzenia albo web prosi jedynie o otwarcie takiej strony.
2. Rozszerzenie tworzy `state`, verifier i challenge PKCE (`S256`), zapisując próbę z TTL w zaufanym kontekście. `client_id` i redirect URI pochodzą z allowlisty, osobno dla development/produkcji.
3. Otwiera się web Asc. Użytkownik loguje się i widzi konto oraz zgodę na powiązanie instalacji.
4. Backend pobiera użytkownika ze zweryfikowanej sesji i wystawia krótko ważny kod, związany z próbą, challenge i redirect URI. Przechowuje hasz kodu, termin ważności i stan zużycia.
5. Redirect wraca do rozszerzenia. Worker sprawdza `state`, a następnie wymienia kod z verifierem.
6. Backend atomowo zużywa kod i tworzy sesję urządzenia. Dwie równoległe wymiany nie mogą obie wygrać.
7. Tylko zaufany kontekst rozszerzenia otrzymuje access/refresh token. Web odczytuje własny stan autoryzacji/urządzeń z API; komunikat UI nie jest dowodem posiadania sesji.

Stary publiczny generator tokenów i parowanie przez DOM wycofujemy. Ręczne wklejanie sekretu do nakładki na dowolnej stronie znika. Zmiana konta wymaga jawnego potwierdzenia i wyczyszczenia danych poprzedniej sesji.

### 5.3 Sesje i transport

- Access token: krótko ważny, z walidowanymi `iss`, `aud`, `sub`, `sid`, `exp`; jego zakres obejmuje tylko potrzebne operacje.
- Refresh: losowy sekret, hasz po stronie serwera, termin ważności, rodzina tokenów, rotacja i wykrywanie ponownego użycia. Jeden refresh w danym czasie dla instalacji.
- Dostęp w rozszerzeniu: access w `storage.session`; trwały refresh tylko w storage ograniczonym do `TRUSTED_CONTEXTS`. `storage.local` nie jest sejfem szyfrującym dane na dysku. Trzeba to uwzględnić w modelu zagrożeń. [Storage Chrome](https://developer.chrome.com/docs/extensions/reference/api/storage).
- Logout/revoke blokuje dalsze operacje serwerowo i czyści stan klienta. Zamknięcie sesji webowej i odwołanie urządzenia mają jasno opisaną semantykę.
- Content script wysyła konkretne intencje, np. `CAPTURE_VIEWPORT`, `GENERATION_START`, `GENERATION_STATUS`, `GENERATION_CANCEL`. Worker sprawdza tab/frame/document i dozwolony zestaw operacji. Nie oferuje dowolnego fetch/URL/nagłówków.
- Sekrety nie trafiają do DOM strony ani logów. Zaufana strona rozszerzenia może prowadzić dłuższy request do API; refresh i capture pozostają koordynowane przez worker.

MV3 może zakończyć service worker. Samo otwarcie portu nie jest gwarancją trwałości, a oczekiwanie na fetch ponad 30 s ma znaczenie dla jego lifecycle. Długie odpowiedzi projektujemy z trwałym `runId`, statusem i obsługą ponownego połączenia; testujemy wybrany transport w prawdziwym Chrome. [Lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle).

### 5.4 Szkic kontraktów API

Prefiks przykładowy: `/api/v1`. Każdy zasób prywatny jest filtrowany po tożsamości z sesji, nie po użytkowniku podanym przez klienta.

| Obszar | Operacje |
| --- | --- |
| Auth | Better Auth `/api/auth/*`; authorize/exchange dla extension, refresh, logout/revoke |
| Konto | `GET /me`, lista i revoke własnych urządzeń, eksport/usunięcie konta |
| Credentials | dodaj/waliduj/listuj metadane/usuń własny klucz; brak endpointu zwracającego pełny klucz |
| Modele | katalog dozwolonych modeli, możliwości vision, ograniczeń i sposobu finansowania |
| Rozmowy | utwórz/listuj/odczytaj/usuń własną rozmowę i jej wiadomości; paginacja |
| Generowanie | utwórz run z `Idempotency-Key`, odczytaj status/zdarzenia, anuluj |
| Usage | autorytatywne `used`, `reserved`, `limit`, `resetAt`, `billingSource`, wersja polityki |
| Billing | checkout/portal oraz podpisane, deduplikowane webhooki dostawcy płatności |

Komunikat ma `protocolVersion`, `requestId`, typ i walidowany payload. Stream, jeśli dodany: `accepted`, `delta`, `usage`, `completed`, `failed`, `cancelled`, z numeracją zdarzeń. Błędy maszynowe obejmują m.in. `AUTH_REQUIRED`, `SESSION_EXPIRED`, `ACCOUNT_MISMATCH`, `QUOTA_EXCEEDED`, `MODEL_NOT_AVAILABLE`, `ATTACHMENT_EXPIRED`, `UPGRADE_REQUIRED`. Wersje extension aktualizują się z opóźnieniem; kontrakty wymagają strategii zgodności i kontrolowanego wymuszenia aktualizacji dla niebezpiecznej wersji.

## 6. Modele, własne klucze i OpenCode

### 6.1 Trzy różne sposoby finansowania

| Tryb | Kto płaci za inference | Podejście dla Asc |
| --- | --- | --- |
| Klucz Asc + abonament Asc | Asc wobec dostawcy, użytkownik wobec Asc | Wymagane uprawnienia, budżet i ledger przed wywołaniem |
| BYOK API OpenAI/Anthropic/OpenRouter | Właściciel klucza u dostawcy | Osobne credentials i usage; brak cichego fallbacku na klucz Asc |
| Plan ChatGPT/Claude | Zależy od oficjalnego programu dostawcy | Osobny adapter autoryzacji, tylko po potwierdzeniu dostępności i zasad |

Klucz API OpenAI nie jest „kluczem do limitu ChatGPT”; standardowe API rozlicza organizację/projekt API. Klucza nie umieszczamy w publicznym kliencie. [OpenAI API](https://developers.openai.com/api/reference/overview).

**ChatGPT/Codex:** istnieje oficjalny Sign in with ChatGPT z opcją używania planu w kwalifikujących się żądaniach. Dokumentacja tej ścieżki opisuje aplikacje open source/lokalne, a dla płatnych lub zdalnie hostowanych kieruje do programu partnerskiego; komercyjne client ID mają ograniczoną dostępność. Asc nie zakłada automatycznego uprawnienia na podstawie integracji działającej w OpenCode. Zapisujemy osobny etap: zgłoszenie, potwierdzenie eligibility i sposobu przechowywania tokenów, następnie POC. [Plan usage](https://developers.openai.com/siwc/token-sharing-open-source), [client ID](https://developers.openai.com/siwc/request-client-id).

Ten adapter nie może być identyczny z kluczem API: aktualne preview ma własne wymagania, m.in. streaming, `store: false` i ograniczenia parametrów, więc potrzebuje oddzielnego kontraktu i testów. [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations).

**Claude:** dokumentacja Anthropic nie dopuszcza oferowania własnego logowania Claude.ai ani pośredniczenia w tokenach Free/Pro/Max w cudzej aplikacji. Dla takiego produktu planujemy API key/oficjalnie wspierany provider; nie kopiujemy tokenów Claude Code. Oficjalne uruchamianie niezmienionego Claude Code ma odrębne warunki i nie jest tym samym co gateway screenshotów Asc. [Authentication and credential use](https://code.claude.com/docs/en/legal-and-compliance).

Niektóre plany Max/Team obejmują osobne kredyty Claude API po powiązaniu Console; mogą zasilać użycie przez własny klucz API, nie oznaczają udostępnienia natywnego limitu czatu. Dostępność należy sprawdzić na koncie użytkownika. [API credits](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers).

### 6.2 Gdzie przechowujemy BYOK

Rekomendacja MVP: dodawanie klucza na prywatnej stronie weba/rozszerzenia, przesłanie TLS do API, zaszyfrowanie per credential i przypisanie do właściciela. Backend odszyfrowuje go tylko na potrzeby wywołania ustalonego dostawcy. Nie obiecujemy zero knowledge: backend musi móc użyć tego klucza.

Wymagania: szyfrowanie uwierzytelnione, wersjonowany klucz szyfrujący poza bazą, procedura rotacji, ograniczone role dostępu, maskowana identyfikacja klucza, usuwanie i redakcja logów. Na POC sprawdzamy KMS/envelope encryption albo wersjonowany master secret w Workers i dokumentujemy ryzyko kompromitacji backendu. Master key nie może być przechowywany obok szyfrogramów w DB.

Klucz jest związany z konkretnym providerem. Brak dowolnego `baseURL` i przekazywania klucza do innego dostawcy podczas fallbacku. Błąd kredytów/401 w BYOK nie przełącza użytkownika automatycznie na płatny zasób Asc. Ewentualny tryb wyłącznie lokalnego klucza to późniejsza, oddzielna architektura z innym modelem prywatności, storage i pomiaru kosztów.

### 6.3 Czy używać OpenCode?

OpenCode jest pełnym narzędziem agentowym z własnym serwerem i zarządzaniem sesjami. `opencode serve` uruchamia proces HTTP; nie dostarcza automatycznie wieloużytkownikowej autoryzacji, rozliczeń i izolacji Asc. [Server](https://opencode.ai/docs/server/).

Do obecnego Q&A rekomenduję cienką warstwę adapterów. OpenCode sam używa AI SDK do providerów, a AI SDK oferuje wspólną specyfikację modeli. POC powinien porównać AI SDK z obecnym SDK/bezpośrednimi API pod kątem Workers, obrazów, usage i błędów; nie kopiujemy całego harnessu tylko po to, by obsłużyć kilka modeli. [OpenCode providers](https://opencode.ai/docs/providers/), [AI SDK](https://ai-sdk.dev/docs/foundations/providers-and-models).

Adapter ma obsłużyć wiadomości, obrazy, stream/cancel, wynik, usage, identyfikator dostawcy i jego błędy. Katalog modeli określa vision/context/output i dozwolone źródła finansowania; selektor UI musi odzwierciedlać rzeczywisty request. OpenCode wraca jako osobny eksperyment przy potrzebie pełnych agentów. Wymaga wtedy izolacji procesu/credentials i ponownej oceny hostingu; nie omija zasad dostępu do subskrypcji.

## 7. Abonament i usage w oknach czasowych

### Fakty i proponowana polityka

Aktualne FAQ T3 Chat opisuje pulę Base odnawianą co **4 godziny**, dodatkową pulę miesięczną oraz rezerwowanie przewidywanego kosztu i późniejsze rozliczenie. Nie opisuje sztywnej liczby wiadomości. [T3 Chat FAQ](https://t3.chat/faq).

Dla Asc proponuję na początek **konfigurowalne okno 5 h** oraz **twardy miesięczny limit kosztowy**. Pięć godzin to propozycja UX do potwierdzenia pomiarami, nie naśladowanie rzekomego limitu T3. Okno startuje od pierwszego kwalifikującego się żądania po resecie, według czasu serwera. Niewykorzystany budżet nie kumuluje się. To okna odnawiane, nie krocząca suma ostatnich pięciu godzin; frontend pokazuje `resetAt` z API.

Na MVP budżet miesięczny obejmuje **całe** użycie, również z kolejnych resetów krótkiego okna. Rezerwa/dokupione kredyty mogą dojść później z jednoznaczną zgodą. Nie włączamy automatycznych dopłat. BYOK nie zużywa modelowych kredytów Asc, ale podlega limitom infrastruktury, załączników i równoległości.

W około 30 dniach mieści się 144 okien po 5 h. Sam reset pozwala więc wielokrotnie zużyć pulę; miesięczny limit jest konieczny do kontroli kosztu abonamentu.

### Jednostka i ekonomia

Nie naliczamy jednej wiadomości jako jednej jednostki kosztu. Długie konteksty, obrazy, modele i reasoning mają różne koszty. Serwer przechowuje dokładne jednostki pieniężne, usage dostawcy i wersję cennika. UI może używać punktów/procentów, ale zasada ich przeliczenia musi być jawna i wersjonowana.

Przed ogłoszeniem cen:

1. Zmierzyć koszt typowych screenshotów, długich rozmów i drogich modeli, wraz z input/cache/output i dodatkowymi opłatami dostawcy.
2. Obliczyć przychód netto po podatkach/opłatach/zwrotach oraz koszt infrastruktury i obsługi.
3. Ustalić docelową marżę i rezerwę na nadużycia; z tego wyprowadzić miesięczny budżet inference i budżet krótkiego okna.
4. Zasymulować przeciętnego, intensywnego i nadużywającego użytkownika, również wiele równoległych kart.
5. Podać cenę, katalog modeli i progi dopiero po tych pomiarach. Aktualne stawki API mają osobny snapshot, nie stałe rozrzucone po JSX. [OpenAI pricing](https://developers.openai.com/api/docs/pricing).

### Rezerwacja i settlement

1. Zweryfikować użytkownika, urządzenie, plan, model, rozmiar danych i limit równoległości.
2. Wyliczyć konserwatywną rezerwę z faktycznego kontekstu, obrazów i maksymalnego outputu. Wymusić ten output na wywołaniu dostawcy.
3. W jednej transakcji PostgreSQL zablokować odpowiedni budżet użytkownika, uwzględnić istniejące rezerwacje, utworzyć `run` i rezerwę pod unikalnym kluczem idempotencji.
4. Zamknąć transakcję przed kontaktem z modelem. Nie trzymać blokady DB podczas generowania.
5. Po końcowym usage rozliczyć koszt dokładnie raz i zwolnić niewykorzystaną część. Zapisać provider request ID i snapshot cen.
6. Po błędzie/rozłączeniu odróżnić brak wywołania od wyniku niepewnego. Nie zwalniać automatycznie całej rezerwy, jeśli dostawca mógł już naliczyć koszt.

Stany: `reserved`, `running`, `completed`, `failed`, `cancelled`, `uncertain`. Reconciliation przetwarza stare niezamknięte runy; gdy provider nie umożliwia odzyskania usage, obowiązuje wcześniej zdefiniowana polityka rozliczenia i obsługi klienta. Brak finalnego usage nie oznacza zera. Wygaśnięcie rezerwy nie może tworzyć bezpłatnych równoległych wywołań. Retry tego samego runu nie może bezwarunkowo uruchomić drugiej płatnej operacji.

KV ani cache nie są autorytetem salda. Ochrona przed burstem jest dodatkowa wobec atomowej rezerwacji. Dodać globalny kill switch, limity kosztu konta/providerów, limit dzienny operacyjny i alarmy.

### Billing

Wybrać operatora płatności po sprawdzeniu warunków produktu i sprzedaży; Polar jest już zależnością, lecz nie ma działającej integracji. Wymagane: checkout, portal, podpis webhooka, zapis event ID i idempotencja, obsługa kolejności zdarzeń, cancel/renewal/refund oraz spójne entitlements. Strona sukcesu checkout nie przyznaje uprawnień. Plan i cena to wersjonowane dane serwera, nie boolean w przeglądarce.

## 8. Dane, historia i prywatność

Minimalne encje do zaprojektowania przed migracjami:

| Encja | Kluczowe odpowiedzialności |
| --- | --- |
| `deviceSession` | user, instalacja, expiries, revokedAt, lastSeenAt, rodzina refresh |
| `authorizationGrant` | hasz kodu, user, PKCE, redirect, expiry, atomowe usedAt |
| `providerCredential` | owner, provider, szyfrogram, wersja klucza, maska, stan walidacji |
| `conversation` / `message` | owner, porządek wiadomości, model, treść i stan; paginacja/usunięcie |
| `attachment` | owner, MIME/bajty/wymiary, klucz obiektu, expiry, stan usunięcia |
| `inferenceRun` | owner, conversation, idempotency, provider ID, status, deadlines |
| `usageReservation` / `usageLedger` | dokładny koszt/rezerwa, cennik, źródło finansowania, settlement |
| `subscription` / `entitlement` | wersja planu, okres rozliczenia, status operatora |
| `billingEvent` / `outbox` | deduplikacja webhooków i trwałe prace po transakcji |

Jedna kanoniczna instalacja zastępuje niespójne `device.deviceId Int` oraz string w `extensionSession`. Identyfikator nie stanowi sekretu. Zmiany schematu wykonujemy addytywnie i testujemy na kopii; nie kasujemy dawnej tabeli z hasłami bez zaplanowanej migracji/retencji.

Pełny screenshot viewportu pozostaje lokalnie tylko do wycięcia fragmentu i jest odrzucany. Użytkownik widzi podgląd tego, co zostanie wysłane, oraz odbiorcę danych. Treści, obrazy, klucze i tokeny nie trafiają do telemetrii. URL usuwa niepotrzebne query/hash; wysłanie pełnego odnośnika wymaga świadomej decyzji.

Historia tekstowa i przechowywanie obrazów mają osobne ustawienia. Propozycja MVP: obrazy w backendzie wyłącznie tymczasowo dla aktywnego runu/retry, z krótkim TTL i cleanup; trwałe zachowanie obrazu w historii wymaga osobnej zgody. Po wygaśnięciu załącznika pokazujemy `attachment expired` i prosimy o ponowne dołączenie. Historia tekstu/odpowiedzi nie udaje, że model nadal ma oryginalny obraz. Podczas otwartej rozmowy extension może ponownie przesłać wybrany crop dla kolejnych pytań, z ponowną wyceną.

Wszystkie pliki mają kontrolę ownership i limity; API sprawdza bajty, MIME i wymiary, nie tylko nazwę i prefiks base64. Krótkotrwałe adresy upload/download muszą być związane z właścicielem. Zdalnych URL obrazów nie traktujemy jako bezpiecznej funkcji fetch backendu; ewentualne pobieranie wymaga ochrony SSRF i przekierowań. Przy obecnej funkcji wystarczy upload wybranego obrazu.

Przed wydaniem ustalamy retencję czatów, załączników, ledgeru i backupów, eksport/usunięcie konta oraz kolejność cleanupu relacji. Polityka produktu ma wskazywać rzeczywistych dostawców przetwarzających screenshoty. Wymogi sklepu obejmują ujawnienie zbierania/użycia/udostępniania danych i świadomą zgodę, również przy zmianie praktyk po instalacji. [Disclosure requirements](https://developer.chrome.com/docs/webstore/program-policies/disclosure-requirements).

## 9. Rozszerzenie i Chrome Web Store

### Pierwsze wydanie

- Uruchamianie przez ikonę i `chrome.commands`, z prawdziwym gestem użytkownika. Ograniczyć automatyczne wstrzykiwanie na wszystkie witryny; zbadać `activeTab` + injection na żądanie, a dostęp stały oferować opcjonalnie dla wybranych domen.
- Tokeny/klucze wyłącznie poza DOM odwiedzanej strony. Prywatny panel rozszerzenia pokazuje konto, źródło finansowania, usage i błędy; nakładka zaznaczenia nie dostaje credentials.
- Capture związane z kartą, oknem, dokumentem i wymiarami obrazu. Scale z rozmiaru bitmapy i viewportu; unieważnienie po zmianie kontekstu. Testy DPR 1/1,25/2, zoom, scroll, wiele okien i strony chronione.
- Jeden kontrolowany reset rozmowy/załączników/stanu przy Escape, zamknięciu i zmianie konta. Kontekst poprzednich wiadomości trafia do modelu w granicach limitu.
- Produkcyjny build nie ma fallbacku do localhost. Przegląd ZIP: sekrety, remote code, source maps, CSP, web-accessible resources, ikony i wersja. Uprawnienia wynikają z istniejących funkcji, nie przyszłych pomysłów. [Permissions policy](https://developer.chrome.com/docs/webstore/program-policies/permissions).

### Działania w przeglądarce — osobny etap po MVP

**Technicznie możliwe:** Chrome udostępnia `scripting`, dostęp do wskazanej karty i możliwość uruchamiania kodu z paczki rozszerzenia. Z tego można zbudować asystowane wypełnianie, zaznaczanie, przewijanie i nawigację. Sama możliwość API nie gwarantuje przyjęcia konkretnego agenta do sklepu. [Scripting API](https://developer.chrome.com/docs/extensions/reference/api/scripting).

Istotne ograniczenie MV3: zakaz zdalnej logiki obejmuje również interpreter złożonych poleceń pobieranych jako dane. **Zamiana kodu modelu na JSON nie jest automatycznym obejściem.** Polityka opisuje określone wyjątki, m.in. Debugger/User Scripts, których trzeba używać zgodnie z przeznaczeniem. [Wymagania MV3](https://developer.chrome.com/docs/webstore/program-policies/mv3-requirements).

Plan etapu działań:

1. Przygotować konkretny projekt funkcji i przykładowe ścieżki do oceny zasad sklepu. Zacząć od asystowanych, skończonych operacji zapisanych w paczce, uruchamianych przez użytkownika. Nie obiecywać dowolnego autonomicznego interpretera planów.
2. Oddzielić sugestię modelu od wykonania. Pakiet zawiera znane możliwości i walidatory; brak `eval`, pobieranych skryptów, dowolnych funkcji i zdalnych wtyczek wykonywalnych.
3. Dla każdego kroku powiązać kartę/dokument/origin, pokazać cel, dane i skutki oraz zapewnić stop/timeout. Po nawigacji ponownie sprawdzić uprawnienia; kroki nie przenoszą się milcząco na inną domenę.
4. Działania zmieniające dane, wysyłające formularz/wiadomość, publikujące lub kupujące wymagają potwierdzenia konkretnej treści i celu. Treść strony jest niezaufana i nie może sama przyznawać narzędziom uprawnień ani znosić potwierdzeń.
5. Zacząć od małej grupy funkcji i testowych witryn. Hasła, płatności, pobieranie/uruchamianie plików i operacje o dużym skutku pozostawić poza pierwszym eksperymentem.
6. Jeśli autonomiczne wykonanie wymaga Debugger API, osobno uzasadnić uprawnienie i zbadać UX ostrzeżenia oraz wymagania przeglądu. Nie włączać go zapobiegawczo w MVP.
7. Przed publicznym dodaniem zmienić opis celu, ujawnienia danych i zgodę, a następnie przejść przegląd nowej wersji. Jeśli model wykonania koliduje z zasadami sklepu, utrzymać wersję asystowaną i rozważyć oddzielny produkt/companion; nie obchodzić przeglądu.

Aktualizacja zasad Chrome Web Store obejmuje też zakaz narzędzi omijających zabezpieczenia i ograniczenia usług AI. Nie planujemy obchodzenia limitów ani używania nieoficjalnych tokenów subskrypcyjnych. [Aktualizacja zasad 2026](https://developer.chrome.com/blog/cws-policy-updates-2026).

## 10. Kolejność prac i kryteria zakończenia

Każda pozycja jest przyszłym zadaniem. Kolejność wynika z zależności; nie jest obietnicą terminu. P0 blokuje udostępnienie publicznego API i płatnego produktu.

### Etap 0 — środowisko i zamknięcie ryzyk prototypu

- [ ] **FND-01:** ustalić przyczynę `XX000`, uruchomić staging PostgreSQL/OAuth, poprawić TLS i walidację konfiguracji. **Gotowe:** logowanie i zapytania do staging działają, brak fallbacku produkcji na lokalne/niepełne sekrety.
- [ ] **SEC-01:** zabezpieczyć/wyłączyć publiczne wydawanie setup tokenów, anonimowe AI oraz operacje na wskazanym `userId`. Usunąć logowanie sekretów/treści. **Gotowe:** testy anonimowego klienta i kont A/B potwierdzają brak wywołania dostawcy i dostępu do cudzych danych.
- [ ] **FND-02:** wykonać backup/restore i próbę migracji kopii obecnej bazy, ustalić baseline i los archiwum. **Gotowe:** odtwarzalna instrukcja i test prawdziwego PostgreSQL, bez zmiany historii zastosowanych migracji.
- [ ] **ARC-01:** zapisać ADR granic auth, domen i sposobu przejścia z Next-auth do API. **Gotowe:** jeden autorytet tożsamości i opis każdego stanu przejściowego.

### Etap 1 — kontrakty i POC hostingu

Zależność: FND-01 i ustalone granice auth.

- [ ] **CON-01:** schematy runtime dla API/RPC, wersje, błędy, request IDs, expiry, limity. **Gotowe:** błędny typ/nadawca/wielkość są odrzucane przed operacją.
- [ ] **HOST-01:** POC Workers opisany w sekcji 3, porównany z Bun/Node. **Gotowe:** raport wyników, wybór runtime i fallback, brak deklaracji oszczędności bez pomiaru.
- [ ] **OPS-01:** osobne dev/staging/prod, sekrety, CI i kontrolowany deployment/rollback. **Gotowe:** migracje mają odrębny krok, a testowy deploy nie używa produkcyjnych danych/kluczy.

### Etap 2 — konto, parowanie i urządzenia

Zależność: CON-01, ARC-01; wdrożenie na wybranym runtime po HOST-01.

- [ ] **AUTH-01:** egzekwowana sesja web oraz token urządzenia, claims, ownership i allowlisty CORS. **Gotowe:** każdy prywatny endpoint ma test anonimowego klienta, konta A i konta B.
- [ ] **AUTH-02:** PKCE, stan próby, jednorazowy grant i zgoda na konto. Usunięcie setup przez DOM. **Gotowe:** replay, błędny verifier/redirect/state i równoległa wymiana przegrywają.
- [ ] **AUTH-03:** refresh single-flight, rotacja, expiry, revoke, logout i lista urządzeń. **Gotowe:** stare/revoked credentials nie wykonują operacji, restart workera nie gubi stanu sesji.
- [ ] **EXT-01:** prywatny UI dla credentials i izolacja storage/RPC/capture. **Gotowe:** strona testowa nie odczytuje sekretów, nie podmienia konta i nie uzyskuje obrazu innej karty.
- [ ] **WEB-01:** ochrona wszystkich prywatnych ścieżek i prawdziwe stany onboardingu. **Gotowe:** login → wykrycie/instalacja → zgoda → połączenie bez fałszywego sukcesu; web działa bez wtyczki.

### Etap 3 — rdzeń pytań, rozmów i odporności

Zależność: AUTH-01/03 i CON-01.

- [ ] **AI-01:** adaptery i rzeczywisty katalog modeli z vision, limitem outputu i informacją o finansowaniu. **Gotowe:** wybór UI odpowiada faktycznemu żądaniu i uprawnieniom użytkownika.
- [ ] **DATA-01:** rozmowy/wiadomości/załączniki z ownership, paginacją, retencją i kontekstem. **Gotowe:** kolejne pytanie ma kontrolowany kontekst, historia nie miesza kont i zgłasza wygaśnięte media.
- [ ] **AI-02:** limity danych, deadline, idempotency, run status i cancel. **Gotowe:** duplikat nie wywołuje modelu ponownie; 401/429/5xx, disconnect i brak usage mają określony wynik.
- [ ] **EXT-02:** capture/crop, podgląd, reset, skróty i aktywacja ikony. **Gotowe:** macierz DPI/zoom/kart/okien oraz brak pozostałych załączników po zmianie konta.
- [ ] **AI-03:** wybrać transport dłuższych odpowiedzi w Chrome. Streaming może być wdrażany po JSON, ale publiczne MVP musi poprawnie działać z dopuszczonymi timeoutami i zamknięciem klienta. **Gotowe:** restart/zerwanie nie dubluje inference ani nie gubi identyfikowalnego stanu runu.
- [ ] **WEB-02:** odczyt historii i rzeczywisty status urządzeń; usunąć fikcyjne statystyki. **Gotowe:** stany loading/empty/error, brak stałych udających saldo/plan.

### Etap 4 — BYOK i kontrola kosztu

Zależność: bezpieczna tożsamość, runy i wybrany adapter.

- [ ] **KEY-01:** szyfrowany magazyn i UI dodania/walidacji/usunięcia klucza API. **Gotowe:** klucz użytkownika A nie trafia do B, content scriptu, logów ani niewłaściwego hosta; udokumentowana rotacja.
- [ ] **USE-01:** cennik, polityki okien, atomowe rezerwy i ledger. **Gotowe:** równoległe karty/urządzenia nie przekraczają limitu; wartości są dokładne i wersjonowane.
- [ ] **USE-02:** reconciliation/outbox, błędy dostawcy i globalny kill switch. **Gotowe:** test awarii przed/po kontakcie z modelem, przed/po settlement i podczas retry; brak nieograniczonej rezerwy lub darmowego wznowienia.
- [ ] **WEB-03:** usage z API z rozdzieleniem Asc/BYOK, reserved/settled i resetAt. **Gotowe:** web/extension pokazują zgodne dane i brak automatycznego przełączenia płatnika.

Po etapach 0–4 można rozważyć zamkniętą betę z BYOK i ograniczoną liczbą kont. Publiczna oferta płatna czeka na następny etap i bramki wydania.

### Etap 5 — płatny produkt Asc

Zależność: USE-01/02, koszty z bety i decyzje cenowe.

- [ ] **BIZ-01:** cennik, katalog modeli, budżet okna i miesiąca po symulacjach kosztowych. **Gotowe:** intensywny scenariusz mieści się w uzgodnionej ekonomii, warunki są czytelne.
- [ ] **PAY-01:** checkout/portal, podpisy i deduplikacja webhooków, entitlements. **Gotowe:** ponowione/out-of-order zdarzenia, cancel, failed payment i refund mają testy; redirect klienta nie odblokowuje planu.
- [ ] **DATA-02:** eksport/usunięcie konta, retencja mediów/logów/backupów i dokumenty produktu. **Gotowe:** przetestowane usunięcie relacji i odwołanie credentials bez pozostawienia aktywnego urządzenia.
- [ ] **REL-01:** monitoring i wsparcie: bez treści, z request/run/provider IDs, kosztami, auth errors, timeoutami i kolejką reconciliation. **Gotowe:** alarmy, instrukcja incydentu i kontrolowany rollback.

### Etap 6 — publikacja Chrome Web Store

Zależność: zamknięte P0, stabilny rdzeń i gotowe ujawnienia danych; płatności tylko jeśli oferta płatna jest częścią release.

- [ ] **STORE-01:** minimalny manifest, produkcyjne domeny/ID, ZIP audit, listing, ikony, screenshoty i polityka prywatności. **Gotowe:** paczka odpowiada opisowi; uprawnienia są uzasadnione istniejącymi funkcjami.
- [ ] **STORE-02:** beta instalowana jak przez użytkownika, z prawdziwym OAuth i kontrolowanym kontem modelowym. **Gotowe:** instalacja/update/reload, odrzucone uprawnienia, brak extension i niedostępna sieć/baza mają poprawny UX.
- [ ] **STORE-03:** przegląd zgłoszenia i stopniowe udostępnienie. **Gotowe:** brak krytycznych incydentów i potwierdzona możliwość szybkiego wyłączenia kosztownej funkcji.

### Etap 7 — oficjalne plany dostawców i eksperyment OpenCode

Może być badany równolegle, ale nie blokuje wersji BYOK/API.

- [ ] **SUB-01:** sprawdzić dostęp Asc do komercyjnego Sign in with ChatGPT, złożyć właściwe zgłoszenie i uzyskać warunki. **Gotowe:** potwierdzone uprawnienie oraz kontrakt tokenów/usage; bez obietnicy terminu dostawcy.
- [ ] **SUB-02:** jeśli dopuszczone, wdrożyć oddzielny adapter i UX limitów planu dostawcy, bez mieszania z saldem Asc. Dla Claude korzystać z kluczy API/kredytów albo nowej, jednoznacznie dopuszczonej integracji.
- [ ] **AGT-01:** ocenić konkretną potrzebę OpenCode kontra prosty adapter modeli; sprawdzić licencję, runtime i izolację. **Gotowe:** ADR z uzasadnieniem oraz ograniczony POC, bez współdzielonego procesu z credentials wielu użytkowników.

### Etap 8 — asystowane działania w przeglądarce

Zależność: stabilne konto, uprawnienia, runy, telemetryka oraz ocena zasad sklepu dla konkretnego sposobu wykonania.

- [ ] **ACT-01:** projekt zakresu i zgodności MV3, z rozróżnieniem danych/sugestii od zdalnej logiki. **Gotowe:** potwierdzona akceptowalna ścieżka publikacji lub wybór ograniczonej wersji asystowanej.
- [ ] **ACT-02:** pakiet znanych operacji, walidacja celów, potwierdzenia, stop i dziennik działań. **Gotowe:** strona/prompt injection nie zmienia uprawnień; zmiana dokumentu unieważnia krok.
- [ ] **ACT-03:** beta na testowych stronach: nawigacja, przewijanie, zaznaczanie i podgląd wypełnienia. **Gotowe:** żadna operacja wysyłająca/zmieniająca dane nie zachodzi poza zaakceptowanym zakresem.
- [ ] **ACT-04:** ponowna ocena uprawnień, listing/consent i review nowej wersji. Pełniejsza autonomia pozostaje osobną decyzją po wynikach bety.

## 11. Bramki wydania i pierwsza paczka prac

Publiczne wydanie blokują: anonimowy płatny inference, dowolne podpisywanie użytkownika, niebezpieczny bridge, brak ownership/rotacji/revoke, nierozwiązane połączenie DB na stagingu, brak kontroli kosztu i niespójność ujawnień danych z paczką.

Minimalna macierz testów do kolejnych etapów:

- Anonim/A/B, błędne claims, stare/revoked tokeny, replay i równoległe zużycie grantu/refresh.
- Złośliwa strona/iframe, fałszywe eventy i syntetyczne skróty; brak sekretów i trwałych identyfikatorów w odpowiedziach do obcych originów.
- Wielkość obrazu/bajty/wymiary, DPR/zoom, wiele kart/okien, restart workera, zmiana konta i reset załączników.
- 401/429/5xx/timeout dostawcy, przerwanie klienta i brak końcowego usage; idempotency i odzyskiwanie niepewnych runów.
- Równoległe rezerwacje na granicy limitu i resetu, dokładne kwoty, settlement raz, wersja cennika, brak mieszania BYOK/Asc.
- Podpis/replay/kolejność webhooków, expiry/cancel/refund; uprawnienia wynikają z backendu.
- Migracja prawdziwego PostgreSQL, backup/restore, retention i usunięcie konta z relacjami.
- E2E login → instalacja/połączenie → zaznaczenie → model → historia/usage, na stagingu i z paczką rozszerzenia.

**Pierwsza paczka do realizacji:** FND-01, SEC-01, FND-02, ARC-01, następnie CON-01 i HOST-01. Nie zaczynamy od płatności, przebudowy dashboardu ani pełnego OpenCode, dopóki granice tożsamości i kosztu pozostają otwarte.

## 12. Decyzje pozostające otwarte

1. Nazwa/domena produkcyjna, hosting Next i sposób routingu jednego originu.
2. Docelowy provider PostgreSQL, region, backup i rozwiązanie obecnego `XX000`.
3. Pierwszy katalog modeli i ich ograniczenia, mierzone koszty obrazów/kontekstu.
4. Cena Asc, budżety krótkie/miesięczne, ewentualny trial oraz warunki BYOK/free.
5. Operator płatności i jego warunki dla planowanej oferty.
6. Retencja tekstu, tymczasowych mediów, archiwum `User` i danych rozliczeniowych.
7. Dostęp komercyjny do planu ChatGPT; ewentualna przyszła oficjalna integracja planów Claude.
8. Dokładny zestaw działań przeglądarkowych akceptowalny w MV3 i review sklepu.

Źródła platform i cenników podlinkowano przy decyzjach. Zweryfikowano je 2026-10-25; dostępność programów, ceny i zasady publikacji sprawdzamy ponownie przed wdrożeniem odpowiedniego etapu.
